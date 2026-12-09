const express = require("express");
const jwt = require("jsonwebtoken");
const { ObjectId } = require("mongodb");
const createRequireAdmin = require("../../middleware/requireAdmin");

const successfulStatuses = new Set(["successful", "completed"]);
const publicStatus = (status) => {
  if (status === "completed") return "successful";
  if (status === "cancelled") return "failed";
  return status || "pending";
};

const getBearerToken = (req) => {
  const header = req.header("Authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
};

const normalizeInputList = (userInputs) => {
  if (!Array.isArray(userInputs)) return null;
  if (!userInputs.every((input) =>
    input &&
    typeof input.name === "string" &&
    input.name.trim() &&
    ["text", "number", "file"].includes(input.type)
  )) return null;
  return userInputs.map((input) => ({
    name: input.name.trim(),
    value: input.value == null ? "" : String(input.value),
    label: typeof input.label === "string" ? input.label : "",
    labelBD: typeof input.labelBD === "string" ? input.labelBD : "",
    type: input.type,
  }));
};

module.exports = (
  withdrawTransactionsCollection,
  usersCollection,
  withdrawPaymentMethodCollection,
  mongoClient
) => {
  const router = express.Router();
  const requireAdmin = createRequireAdmin(usersCollection);

  const authenticateUser = (req, res, next) => {
    const token = getBearerToken(req);
    if (!token) return res.status(401).json({ error: "Authentication required" });
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (!ObjectId.isValid(decoded.userId)) {
        return res.status(401).json({ error: "Invalid user token" });
      }
      req.authenticatedUserId = decoded.userId;
      return next();
    } catch (error) {
      return res.status(401).json({ error: "Invalid or expired token" });
    }
  };

  const withMongoTransaction = async (callback) => {
    if (!mongoClient || typeof mongoClient.startSession !== "function") {
      return callback(undefined);
    }
    const session = mongoClient.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await callback(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  };

  // Customer submission: identity comes from the bearer token, never the request body.
  router.post("/", authenticateUser, async (req, res) => {
    try {
      const { paymentMethod, channel, userInputs } = req.body;
      const amount = Number(req.body.amount);
      if (req.body.userId && req.body.userId !== req.authenticatedUserId) {
        return res.status(403).json({ error: "You can only create a withdrawal for your own account" });
      }
      if (!paymentMethod || !Number.isFinite(amount) || !Array.isArray(userInputs)) {
        return res.status(400).json({ error: "Payment method, amount, and submitted fields are required" });
      }
      if (amount < 800 || amount > 30000) {
        return res.status(400).json({ error: "Amount must be between ৳800 and ৳30,000" });
      }
      if (!paymentMethod.methodName || !paymentMethod.methodImage) {
        return res.status(400).json({ error: "Payment method details are missing" });
      }

      const method = await withdrawPaymentMethodCollection.findOne({
        methodName: paymentMethod.methodName,
        status: "active",
      });
      if (!method) return res.status(404).json({ error: "Active payment method not found" });

      const submittedByName = new Map(userInputs.map((input) => [input?.name, input]));
      const canonicalInputs = [];
      for (const configuredInput of method.userInputs || []) {
        const submitted = submittedByName.get(configuredInput.name);
        const value = submitted?.value == null ? "" : String(submitted.value);
        if (configuredInput.isRequired === "true" && !value.trim()) {
          return res.status(400).json({
            error: `Required field ${configuredInput.label || configuredInput.name} is missing`,
          });
        }
        canonicalInputs.push({
          name: configuredInput.name,
          value,
          label: configuredInput.label || "",
          labelBD: configuredInput.labelBD || "",
          type: configuredInput.type,
        });
      }

      const userId = new ObjectId(req.authenticatedUserId);
      const user = await usersCollection.findOne({ _id: userId });
      if (!user) return res.status(404).json({ error: "User not found" });
      const openRequests = await withdrawTransactionsCollection
        .find({ userId, status: { $in: ["pending", "processing"] } })
        .toArray();
      const reservedAmount = openRequests.reduce(
        (sum, transaction) => sum + Number(transaction.amount || 0),
        0
      );
      if (Number(user.balance || 0) - reservedAmount < amount) {
        return res.status(400).json({
          error: "The withdrawal amount exceeds the available balance in the user's account.",
        });
      }

      const allowedGateways = Array.isArray(method.gateway) ? method.gateway : [];
      const gateway = paymentMethod.gateway || "";
      if (allowedGateways.length && !allowedGateways.includes(gateway)) {
        return res.status(400).json({ error: "Selected gateway is not available for this method" });
      }

      const transaction = {
        userId,
        paymentMethod: {
          methodName: method.methodName,
          methodImage: method.methodImage,
          gateway,
        },
        channel: typeof channel === "string" ? channel : "",
        amount,
        userInputs: canonicalInputs,
        status: "pending",
        reason: "",
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const result = await withdrawTransactionsCollection.insertOne(transaction);
      return res.status(201).json({
        message: "Withdraw transaction created",
        data: { insertedId: result.insertedId },
      });
    } catch (err) {
      console.error("Error in POST /withdrawTransactions:", err);
      return res.status(500).json({ error: "Unable to submit withdrawal request" });
    }
  });

  // Only admins may inspect the full request list and linked customer details.
  router.get("/", requireAdmin, async (_req, res) => {
    try {
      const transactions = await withdrawTransactionsCollection
        .aggregate([
          {
            $lookup: {
              from: "users",
              localField: "userId",
              foreignField: "_id",
              as: "userInfo",
            },
          },
          { $unwind: { path: "$userInfo", preserveNullAndEmptyArrays: true } },
          {
            $project: {
              _id: 1,
              userId: 1,
              paymentMethod: 1,
              channel: 1,
              amount: 1,
              userInputs: 1,
              status: 1,
              reason: 1,
              createdAt: 1,
              updatedAt: 1,
              userInfo: {
                username: 1,
                number: 1,
                role: 1,
                balance: 1,
                deposit: 1,
                createdAt: 1,
                lastLoginAt: 1,
              },
            },
          },
          { $sort: { createdAt: -1 } },
        ])
        .toArray();
      return res.status(200).json(transactions);
    } catch (err) {
      console.error("Error in GET /withdrawTransactions:", err);
      return res.status(500).json({ error: "Unable to load withdrawal requests" });
    }
  });

  // Edit customer-submitted fields and move the request through the admin workflow.
  router.patch("/:id", requireAdmin, async (req, res) => {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: "Invalid transaction ID" });
    }

    try {
      const transactionId = new ObjectId(req.params.id);
      const transaction = await withdrawTransactionsCollection.findOne({ _id: transactionId });
      if (!transaction) return res.status(404).json({ error: "Transaction not found" });
      if (successfulStatuses.has(transaction.status)) {
        return res.status(409).json({ error: "A successful withdrawal is locked to prevent balance inconsistencies" });
      }

      const patch = {};
      if (Object.hasOwn(req.body, "amount")) {
        const amount = Number(req.body.amount);
        if (!Number.isFinite(amount) || amount <= 0 || amount > 30000) {
          return res.status(400).json({ error: "Amount must be greater than zero and no more than ৳30,000" });
        }
        patch.amount = amount;
      }
      if (Object.hasOwn(req.body, "userInputs")) {
        const normalized = normalizeInputList(req.body.userInputs);
        if (!normalized) return res.status(400).json({ error: "Submitted fields are invalid" });
        patch.userInputs = normalized;
      }
      if (Object.hasOwn(req.body, "channel")) {
        if (typeof req.body.channel !== "string" || req.body.channel.length > 120) {
          return res.status(400).json({ error: "Channel must be a text value of 120 characters or less" });
        }
        patch.channel = req.body.channel;
      }
      if (Object.hasOwn(req.body, "reason")) {
        if (typeof req.body.reason !== "string" || req.body.reason.length > 1000) {
          return res.status(400).json({ error: "Reason must be text of 1,000 characters or less" });
        }
        patch.reason = req.body.reason.trim();
      }

      let targetStatus = publicStatus(transaction.status);
      if (Object.hasOwn(req.body, "status")) {
        const requestedStatus = req.body.status;
        const allowed = ["pending", "processing", "successful", "failed", "completed", "cancelled"];
        if (!allowed.includes(requestedStatus)) {
          return res.status(400).json({ error: "Status must be pending, processing, successful, or failed" });
        }
        targetStatus = publicStatus(requestedStatus);
      }
      if (targetStatus === "failed" && !(patch.reason || transaction.reason || "").trim()) {
        return res.status(400).json({ error: "Add a reason when marking a withdrawal failed" });
      }
      patch.status = targetStatus;
      patch.updatedAt = new Date();

      const finalAmount = patch.amount ?? Number(transaction.amount);
      const userId = transaction.userId instanceof ObjectId
        ? transaction.userId
        : new ObjectId(transaction.userId);

      await withMongoTransaction(async (session) => {
        if (targetStatus === "successful") {
          const otherOpenRequests = await withdrawTransactionsCollection
            .find(
              {
                userId,
                _id: { $ne: transactionId },
                status: { $in: ["pending", "processing"] },
              },
              session ? { session } : undefined
            )
            .toArray();
          const reservedForOtherRequests = otherOpenRequests.reduce(
            (sum, request) => sum + Number(request.amount || 0),
            0
          );
          const debit = await usersCollection.updateOne(
            { _id: userId, balance: { $gte: finalAmount + reservedForOtherRequests } },
            { $inc: { balance: -finalAmount, withdraw: finalAmount } },
            session ? { session } : undefined
          );
          if (debit.matchedCount !== 1) {
            const error = new Error("Insufficient customer balance to complete this withdrawal");
            error.statusCode = 400;
            throw error;
          }
        }

        const updated = await withdrawTransactionsCollection.updateOne(
          { _id: transactionId, status: transaction.status },
          { $set: patch },
          session ? { session } : undefined
        );
        if (updated.matchedCount !== 1) {
          const error = new Error("Withdrawal request changed while you were editing it; refresh and try again");
          error.statusCode = 409;
          throw error;
        }
      });

      return res.status(200).json({
        message: "Withdrawal request updated",
        data: { status: targetStatus, amount: finalAmount },
      });
    } catch (err) {
      if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
      console.error("Error in PATCH /withdrawTransactions:", err);
      return res.status(500).json({ error: "Unable to update withdrawal request" });
    }
  });

  router.delete("/:id", requireAdmin, async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ error: "Invalid transaction ID" });
      }
      const transaction = await withdrawTransactionsCollection.findOne({
        _id: new ObjectId(req.params.id),
      });
      if (!transaction) return res.status(404).json({ error: "Transaction not found" });
      if (successfulStatuses.has(transaction.status)) {
        return res.status(409).json({ error: "Successful withdrawals cannot be deleted" });
      }
      const result = await withdrawTransactionsCollection.deleteOne({
        _id: new ObjectId(req.params.id),
        status: transaction.status,
      });
      if (result.deletedCount !== 1) return res.status(409).json({ error: "Withdrawal request changed; refresh and try again" });
      return res.status(200).json({ message: "Transaction deleted" });
    } catch (err) {
      console.error("Error in DELETE /withdrawTransactions:", err);
      return res.status(500).json({ error: "Unable to delete withdrawal request" });
    }
  });

  router.get("/user/:userId", authenticateUser, async (req, res) => {
    try {
      const { userId } = req.params;
      if (!ObjectId.isValid(userId)) return res.status(400).json({ error: "Invalid user ID" });
      if (req.authenticatedUserId !== userId) {
        return res.status(403).json({ error: "You can only view your own withdrawal requests" });
      }
      const transactions = await withdrawTransactionsCollection
        .find({ userId: new ObjectId(userId) })
        .sort({ createdAt: -1 })
        .toArray();
      return res.status(200).json(transactions);
    } catch (err) {
      console.error("Error in GET /withdrawTransactions/user/:userId:", err);
      return res.status(500).json({ error: "Unable to load withdrawal requests" });
    }
  });

  return router;
};

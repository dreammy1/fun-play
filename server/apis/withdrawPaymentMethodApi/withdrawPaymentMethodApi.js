const express = require("express");
const { ObjectId } = require("mongodb");
const createRequireAdmin = require("../../middleware/requireAdmin");

const validateMethod = (body) => {
  const {
    methodName,
    methodNameBD,
    methodImage,
    color,
    backgroundColor,
    buttonColor,
    userInputs = [],
    status = "active",
  } = body;

  if (
    ![methodName, methodNameBD, methodImage, color, backgroundColor, buttonColor].every(
      (value) => typeof value === "string" && value.trim()
    )
  ) {
    return "Method name, Bengali name, method image, and colors are required";
  }
  if (!Array.isArray(userInputs)) return "User inputs must be a list";
  if (!userInputs.every((input) =>
    input &&
    typeof input.name === "string" &&
    input.name.trim() &&
    ["text", "number", "file"].includes(input.type)
  )) {
    return "Each user input needs a name and a valid type";
  }
  if (!Array.isArray(body.gateway ?? [])) return "Gateways must be a list";
  if (!["active", "inactive"].includes(status)) return "Invalid status value";
  return null;
};

module.exports = (withdrawPaymentMethodCollection, usersCollection) => {
  const router = express.Router();
  const requireAdmin = createRequireAdmin(usersCollection);

  router.post("/", requireAdmin, async (req, res) => {
    try {
      const error = validateMethod(req.body);
      if (error) return res.status(400).json({ error });

      const {
        methodName,
        methodNameBD,
        methodImage,
        gateway = [],
        color,
        userInputs = [],
        paymentPageImage = "",
        instruction = "",
        instructionBD = "",
        status = "active",
        backgroundColor,
        buttonColor,
      } = req.body;
      const newMethod = {
        methodName: methodName.trim(),
        methodNameBD: methodNameBD.trim(),
        methodImage,
        gateway,
        color,
        userInputs,
        paymentPageImage,
        instruction,
        instructionBD,
        createdAt: new Date(),
        status,
        backgroundColor,
        buttonColor,
      };

      const result = await withdrawPaymentMethodCollection.insertOne(newMethod);
      return res.status(201).json({
        message: "Withdraw payment method created",
        data: { insertedId: result.insertedId },
      });
    } catch (err) {
      console.error("Error in POST /withdrawPaymentMethod:", err);
      return res.status(500).json({ error: "Unable to create withdrawal method" });
    }
  });

  router.get("/", async (_req, res) => {
    try {
      const methods = await withdrawPaymentMethodCollection.find({}).toArray();
      return res.status(200).json(methods);
    } catch (err) {
      console.error("Error in GET /withdrawPaymentMethod:", err);
      return res.status(500).json({ error: "Unable to load withdrawal methods" });
    }
  });

  router.get("/:id", async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ error: "Invalid method ID" });
      }
      const method = await withdrawPaymentMethodCollection.findOne({
        _id: new ObjectId(req.params.id),
      });
      if (!method) return res.status(404).json({ error: "Method not found" });
      return res.status(200).json(method);
    } catch (err) {
      console.error("Error in GET /withdrawPaymentMethod/:id:", err);
      return res.status(500).json({ error: "Unable to load withdrawal method" });
    }
  });

  router.put("/:id", requireAdmin, async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ error: "Invalid method ID" });
      }
      const error = validateMethod(req.body);
      if (error) return res.status(400).json({ error });

      const {
        methodName,
        methodNameBD,
        methodImage,
        gateway = [],
        color,
        userInputs = [],
        paymentPageImage = "",
        instruction = "",
        instructionBD = "",
        status = "active",
        backgroundColor,
        buttonColor,
      } = req.body;
      const result = await withdrawPaymentMethodCollection.updateOne(
        { _id: new ObjectId(req.params.id) },
        {
          $set: {
            methodName: methodName.trim(),
            methodNameBD: methodNameBD.trim(),
            methodImage,
            gateway,
            color,
            userInputs,
            paymentPageImage,
            instruction,
            instructionBD,
            status,
            backgroundColor,
            buttonColor,
            updatedAt: new Date(),
          },
        }
      );
      if (!result.matchedCount) return res.status(404).json({ error: "Method not found" });
      return res.status(200).json({ message: "Withdraw payment method updated" });
    } catch (err) {
      console.error("Error in PUT /withdrawPaymentMethod:", err);
      return res.status(500).json({ error: "Unable to update withdrawal method" });
    }
  });

  router.delete("/:id", requireAdmin, async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ error: "Invalid method ID" });
      }
      const result = await withdrawPaymentMethodCollection.deleteOne({
        _id: new ObjectId(req.params.id),
      });
      if (!result.deletedCount) return res.status(404).json({ error: "Method not found" });
      return res.status(200).json({ message: "Withdraw payment method deleted" });
    } catch (err) {
      console.error("Error in DELETE /withdrawPaymentMethod:", err);
      return res.status(500).json({ error: "Unable to delete withdrawal method" });
    }
  });

  return router;
};

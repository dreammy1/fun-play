const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");
const { ObjectId } = require("mongodb");

const withdrawMethodApi = require("../apis/withdrawPaymentMethodApi/withdrawPaymentMethodApi");
const withdrawTransactionsApi = require("../apis/withdrawTransactionsApi/withdrawTransactionsApi");

const JWT_SECRET = "withdrawal-management-test-secret";
process.env.JWT_SECRET = JWT_SECRET;

function createFixture() {
  const customerId = new ObjectId();
  const adminId = new ObjectId();
  const transactionId = new ObjectId();
  const method = {
    _id: new ObjectId(),
    methodName: "Test Wallet",
    methodNameBD: "পরীক্ষা ওয়ালেট",
    methodImage: "/uploads/wallet.png",
    gateway: ["Mobile banking"],
    status: "active",
    userInputs: [{ name: "account", label: "Account number", labelBD: "অ্যাকাউন্ট", type: "text", isRequired: "true" }],
  };
  let balance = 5000;
  let withdraw = 0;
  const methods = [method];
  const transactions = [];
  const usersCollection = {
    findOne: async (query) => {
      const id = query?._id?.toString();
      if (id === adminId.toString() && query.role === "admin") {
        return { _id: adminId, username: "admin", role: "admin" };
      }
      if (id === customerId.toString() && !query.role) {
        return { _id: customerId, username: "customer", role: "user", balance, withdraw };
      }
      return null;
    },
    updateOne: async (filter, update) => {
      if (filter._id.toString() !== customerId.toString()) return { matchedCount: 0, modifiedCount: 0 };
      if (filter.balance?.$gte !== undefined && balance < filter.balance.$gte) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      if (update.$inc) {
        balance += update.$inc.balance || 0;
        withdraw += update.$inc.withdraw || 0;
      }
      return { matchedCount: 1, modifiedCount: 1 };
    },
  };
  const methodCollection = {
    find: () => ({ toArray: async () => methods }),
    findOne: async (query) => methods.find((entry) => entry.methodName === query.methodName && (!query.status || entry.status === query.status)) || null,
    insertOne: async (entry) => {
      const inserted = { ...entry, _id: new ObjectId() };
      methods.push(inserted);
      return { insertedId: inserted._id };
    },
  };
  const transactionCollection = {
    find: (query) => ({
      toArray: async () => transactions.filter((entry) => {
        if (query.userId && entry.userId.toString() !== query.userId.toString()) return false;
        if (query.status?.$in && !query.status.$in.includes(entry.status)) return false;
        if (query._id?.$ne && entry._id.toString() === query._id.$ne.toString()) return false;
        return true;
      }),
      sort: () => ({ toArray: async () => transactions.filter((entry) => entry.userId.toString() === query.userId.toString()) }),
    }),
    findOne: async ({ _id }) => transactions.find((entry) => entry._id.toString() === _id.toString()) || null,
    insertOne: async (entry) => {
      transactions.push({ ...entry, _id: transactionId });
      return { insertedId: transactionId };
    },
    updateOne: async (filter, update) => {
      const entry = transactions.find((item) => item._id.toString() === filter._id.toString() && (filter.status === undefined || item.status === filter.status));
      if (!entry) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(entry, update.$set);
      return { matchedCount: 1, modifiedCount: 1 };
    },
    deleteOne: async () => ({ deletedCount: 0 }),
    aggregate: () => ({ toArray: async () => transactions }),
  };
  const mongoClient = {
    startSession: () => ({
      withTransaction: async (callback) => callback(),
      endSession: async () => {},
    }),
  };
  const app = express();
  app.use(express.json());
  app.use("/withdrawPaymentMethod", withdrawMethodApi(methodCollection, usersCollection));
  app.use("/withdrawTransactions", withdrawTransactionsApi(transactionCollection, usersCollection, methodCollection, mongoClient));

  const tokenFor = (id) => jwt.sign({ userId: id.toString() }, JWT_SECRET);
  return {
    app,
    customerId,
    adminId,
    transactionId,
    method,
    methods,
    transactions,
    get balance() { return balance; },
    get withdraw() { return withdraw; },
    customerToken: tokenFor(customerId),
    adminToken: tokenFor(adminId),
  };
}

async function startServer(t, app) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

const request = (url, token, body, method = body ? "POST" : "GET") => fetch(url, {
  method,
  headers: {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(body ? { "Content-Type": "application/json" } : {}),
  },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

const methodPayload = (overrides = {}) => ({
  methodName: "Test Wallet",
  methodNameBD: "পরীক্ষা ওয়ালেট",
  methodImage: "/uploads/wallet.png",
  color: "#000000",
  backgroundColor: "#ffffff",
  buttonColor: "#000000",
  ...overrides,
});

const submissionPayload = (fixture, overrides = {}) => ({
  userId: fixture.customerId.toString(),
  paymentMethod: {
    methodName: fixture.method.methodName,
    methodImage: fixture.method.methodImage,
    gateway: "Mobile banking",
  },
  channel: "Test Wallet",
  amount: 1200,
  userInputs: [{ name: "account", value: "01700000000", label: "Account number", labelBD: "অ্যাকাউন্ট", type: "text" }],
  ...overrides,
});

test("withdrawal method create requires admin auth and a method image", async (t) => {
  const fixture = createFixture();
  const base = await startServer(t, fixture.app);

  const unauthorized = await request(`${base}/withdrawPaymentMethod`, null, methodPayload());
  assert.equal(unauthorized.status, 401);

  const invalid = await request(`${base}/withdrawPaymentMethod`, fixture.adminToken, methodPayload({ methodImage: "" }));
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /image/i);

  const created = await request(`${base}/withdrawPaymentMethod`, fixture.adminToken, methodPayload({ methodName: "Another wallet" }));
  assert.equal(created.status, 201);
  assert.equal(fixture.methods.length, 2);
});

test("customer withdrawal is stored pending under the token owner, regardless of submitted status", async (t) => {
  const fixture = createFixture();
  const base = await startServer(t, fixture.app);
  const response = await request(`${base}/withdrawTransactions`, fixture.customerToken, submissionPayload(fixture, { status: "successful" }));
  const body = await response.json();

  assert.equal(response.status, 201, JSON.stringify(body));
  assert.equal(fixture.transactions.length, 1);
  assert.equal(fixture.transactions[0].userId.toString(), fixture.customerId.toString());
  assert.equal(fixture.transactions[0].status, "pending");
});

test("admin request list is protected and customer cannot forge another user ID", async (t) => {
  const fixture = createFixture();
  const base = await startServer(t, fixture.app);
  const listWithoutToken = await request(`${base}/withdrawTransactions`, null);
  assert.equal(listWithoutToken.status, 401);

  const forged = await request(`${base}/withdrawTransactions`, fixture.customerToken, submissionPayload(fixture, { userId: new ObjectId().toString() }));
  assert.equal(forged.status, 403);
  assert.equal(fixture.transactions.length, 0);
});

test("admin can edit submitted fields, process a request, and deduct balance once on success", async (t) => {
  const fixture = createFixture();
  const base = await startServer(t, fixture.app);
  const created = await request(`${base}/withdrawTransactions`, fixture.customerToken, submissionPayload(fixture));
  assert.equal(created.status, 201);
  const id = fixture.transactionId.toString();

  const edited = await request(`${base}/withdrawTransactions/${id}`, fixture.adminToken, {
    amount: 1400,
    channel: "Updated channel",
    status: "processing",
    reason: "Reviewing account details",
    userInputs: [{ name: "account", value: "01711111111", label: "Account number", labelBD: "অ্যাকাউন্ট", type: "text" }],
  }, "PATCH");
  assert.equal(edited.status, 200, await edited.text());
  assert.equal(fixture.transactions[0].amount, 1400);
  assert.equal(fixture.transactions[0].userInputs[0].value, "01711111111");
  assert.equal(fixture.transactions[0].status, "processing");
  assert.equal(fixture.balance, 5000);

  const successful = await request(`${base}/withdrawTransactions/${id}`, fixture.adminToken, { status: "successful" }, "PATCH");
  assert.equal(successful.status, 200, await successful.text());
  assert.equal(fixture.transactions[0].status, "successful");
  assert.equal(fixture.balance, 3600);
  assert.equal(fixture.withdraw, 1400);

  const repeated = await request(`${base}/withdrawTransactions/${id}`, fixture.adminToken, { status: "successful" }, "PATCH");
  assert.equal(repeated.status, 409);
  assert.equal(fixture.balance, 3600);
});

test("failed requests require a reason and do not change the customer balance", async (t) => {
  const fixture = createFixture();
  const base = await startServer(t, fixture.app);
  await request(`${base}/withdrawTransactions`, fixture.customerToken, submissionPayload(fixture));
  const id = fixture.transactionId.toString();

  const missingReason = await request(`${base}/withdrawTransactions/${id}`, fixture.adminToken, { status: "failed" }, "PATCH");
  assert.equal(missingReason.status, 400);
  const failed = await request(`${base}/withdrawTransactions/${id}`, fixture.adminToken, { status: "failed", reason: "Invalid account" }, "PATCH");
  assert.equal(failed.status, 200);
  assert.equal(fixture.transactions[0].status, "failed");
  assert.equal(fixture.balance, 5000);
});

test("successful payout preserves balance reserved for other open requests", async (t) => {
  const fixture = createFixture();
  const base = await startServer(t, fixture.app);
  await request(`${base}/withdrawTransactions`, fixture.customerToken, submissionPayload(fixture));
  const otherRequest = {
    _id: new ObjectId(),
    userId: fixture.customerId,
    amount: 4000,
    status: "pending",
  };
  fixture.transactions.push(otherRequest);

  const blocked = await request(`${base}/withdrawTransactions/${fixture.transactionId}`, fixture.adminToken, { status: "successful" }, "PATCH");
  assert.equal(blocked.status, 400);
  assert.equal(fixture.balance, 5000);
  assert.equal(fixture.transactions[0].status, "pending");

  otherRequest.amount = 3000;
  const allowed = await request(`${base}/withdrawTransactions/${fixture.transactionId}`, fixture.adminToken, { status: "successful" }, "PATCH");
  assert.equal(allowed.status, 200);
  assert.equal(fixture.balance, 3800);
});

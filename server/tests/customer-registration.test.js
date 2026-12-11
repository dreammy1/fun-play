const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { ObjectId } = require("mongodb");
const usersApi = require("../apis/usersApi/usersApi");

function createFixture(existingUsers = []) {
  const users = [...existingUsers];
  const duplicateLookupQueries = [];
  let insertedUser = null;

  const usersCollection = {
    findOne: async (query) => {
      if (Array.isArray(query?.$or)) {
        duplicateLookupQueries.push(query);
        return (
          users.find((existingUser) =>
            query.$or.some((condition) =>
              Object.entries(condition).every(([key, value]) => {
                if (value === undefined || value === null) {
                  return existingUser[key] == null;
                }
                return existingUser[key] === value;
              })
            )
          ) || null
        );
      }

      if (query?.referId) {
        return users.find((user) => user.referId === query.referId) || null;
      }

      return null;
    },
    insertOne: async (user) => {
      insertedUser = { ...user, _id: new ObjectId() };
      users.push(insertedUser);
      return { insertedId: insertedUser._id };
    },
  };

  const app = express();
  app.use(express.json());
  app.locals.db = {
    collection: () => ({ findOne: async () => null }),
  };
  app.use("/users", usersApi(usersCollection, {}, {}, {}));

  return {
    app,
    duplicateLookupQueries,
    get insertedUser() {
      return insertedUser;
    },
  };
}

async function startServer(t, app) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(
    () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      })
  );
  return `http://127.0.0.1:${server.address().port}`;
}

async function postRegistration(baseUrl, user) {
  const response = await fetch(`${baseUrl}/users/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(user),
  });
  return { response, body: await response.json() };
}

test("new registration is not rejected when an existing account has no phone number", async (t) => {
  const fixture = createFixture([{ username: "bootstrap-admin", role: "admin" }]);
  const baseUrl = await startServer(t, fixture.app);
  const number = "01712345678";

  const { response, body } = await postRegistration(baseUrl, {
    username: "fresh-customer",
    password: "SecurePass123",
    number,
  });

  assert.equal(response.status, 201);
  assert.ok(body.insertedId);
  assert.equal(fixture.insertedUser.number, number);
  assert.deepEqual(fixture.duplicateLookupQueries[0], {
    $or: [
      { username: "fresh-customer" },
      { number },
      { phone: number },
    ],
  });
});

test("registration still rejects a duplicate username", async (t) => {
  const fixture = createFixture([
    { username: "taken-name", number: "01800000000" },
  ]);
  const baseUrl = await startServer(t, fixture.app);

  const { response, body } = await postRegistration(baseUrl, {
    username: "taken-name",
    password: "SecurePass123",
    number: "01712345678",
  });

  assert.equal(response.status, 400);
  assert.equal(body.error, "User already exists");
});

test("registration still rejects a duplicate number", async (t) => {
  const fixture = createFixture([
    { username: "existing-customer", number: "01712345678" },
  ]);
  const baseUrl = await startServer(t, fixture.app);

  const { response, body } = await postRegistration(baseUrl, {
    username: "new-customer",
    password: "SecurePass123",
    number: "01712345678",
  });

  assert.equal(response.status, 400);
  assert.equal(body.error, "User already exists");
});

const jwt = require("jsonwebtoken");
const { ObjectId } = require("mongodb");

const createRequireAdmin = (usersCollection) => async (req, res, next) => {
  const authHeader = req.header("Authorization") || "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (!token) {
    return res.status(401).json({ error: "Admin authentication required" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (!ObjectId.isValid(decoded.userId)) {
      return res.status(401).json({ error: "Invalid admin token" });
    }

    const admin = await usersCollection.findOne({
      _id: new ObjectId(decoded.userId),
      role: "admin",
    });
    if (!admin) {
      return res.status(403).json({ error: "Admin access required" });
    }

    req.admin = { id: admin._id, username: admin.username };
    return next();
  } catch (error) {
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
      return res.status(401).json({ error: "Invalid or expired admin token" });
    }
    console.error("Admin authentication failed:", error);
    return res.status(500).json({ error: "Admin authentication failed" });
  }
};

module.exports = createRequireAdmin;

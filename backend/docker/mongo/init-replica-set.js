// Idempotent single-node replica-set bootstrap, run by the compose healthcheck.
// Exits 0 only when this node is PRIMARY (i.e. transactions are available).
//
// The member host is "mongo:27017" (the compose service name), which is what
// containers on the compose network use. From the host machine, connect with
// `directConnection=true` (see backend/.env.example).
try {
  rs.status();
} catch (error) {
  if (error.codeName === "NotYetInitialized") {
    rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "mongo:27017" }] });
  } else {
    throw error;
  }
}

if (!db.hello().isWritablePrimary) {
  quit(1);
}

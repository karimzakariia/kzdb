// The journeys create and change data, so they only ever run against a throwaway database.
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

/** Throws unless the environment the server will read points at a local z_ci database. */
export function assertThrowawayDatabase(env = process.env) {
  const problems = [];
  if (!LOCAL_HOSTS.has(env.DB_HOST)) problems.push("DB_HOST must be 127.0.0.1 or localhost");
  if (!String(env.DB_NAME || "").startsWith("z_ci")) problems.push("DB_NAME must start with z_ci");
  if (env.NODE_ENV === "production") problems.push("NODE_ENV must not be production");
  if (problems.length) throw new Error(`E2E refused to run: ${problems.join("; ")}.`);
}

export default class Database {
  constructor() {
    throw new Error("better-sqlite3 cannot run on Cloudflare Workers. The Worker reads and writes the D1 binding DB.")
  }
}

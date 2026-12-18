import { homedir } from "node:os";
import { join } from "node:path";

const stateDir = () => join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"), "slagent");

export const socketPath = () => process.env.SLAGENT_SOCKET ?? join(stateDir(), "daemon.sock");

export const databasePath = () => join(stateDir(), "slagent.sqlite");

export { stateDir };

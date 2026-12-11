// Entry path of a project server: node ui/server/core/index.js /path/to/your/project
// The path is kept for `npm start`, `start_server` and process recognition (orphan-servers.js,
// server-port.sh), and a self-restart respawns the same argv. The server is ../start/project-server.js.
import "../start/project-server.js";

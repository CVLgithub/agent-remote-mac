// A small web server as a project would start one, on the "other" computer. It runs in a terminal of the thread.
import { createServer } from "node:http";

const big = Buffer.alloc(12 * 1024 * 1024, "Agent Remote ");
const server = createServer((request, response) => {
  if (request.url === "/gross") return response.end(big);
  if (request.url === "/wartet") return;
  if (request.url === "/langsam") return setTimeout(() => response.end("langsam"), 300);
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<h1>Demo-Seite</h1><p>${request.headers.host}</p>`);
});
// Stands for the live-reload socket of a real dev server: whatever arrives goes back.
server.on("upgrade", (_request, socket) => {
  socket.on("error", () => socket.destroy());
  socket.write("HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: echo\r\n\r\n");
  socket.pipe(socket);
});
server.listen(Number(process.argv[2]), "127.0.0.1", () => console.log(`Demo-Server bereit: http://localhost:${process.argv[2]}/`));

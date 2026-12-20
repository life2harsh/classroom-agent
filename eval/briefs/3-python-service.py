"""Simple HTTP service that responds Hello, World on port 8080 for 10 seconds."""
import http.server
import threading
import time

class HelloHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/":
            self.send_response(200)
            self.send_header("Content-type", "text/plain")
            self.end_headers()
            self.wfile.write(b"Hello, World!")
        else:
            self.send_response(404)
            self.end_headers()

    def log_message(self, format, *args):
        pass  # Suppress logging

def run_server():
    server = http.server.HTTPServer(("0.0.0.0", 8080), HelloHandler)
    server.timeout = 10
    server.handle_request()  # Handle exactly one request then exit
    server.server_close()

if __name__ == "__main__":
    t = threading.Thread(target=run_server, daemon=True)
    t.start()
    t.join(timeout=15)
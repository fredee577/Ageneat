"""仅用于本地协议测试，不访问真实资源。 / Local protocol fixture without resource access."""
import json
import queue
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from socketserver import TCPServer

mode, scenario = sys.argv[1:3]
initialized = False
initializations = 0
requests = []
events = queue.Queue()

def reply(message):
    global initialized, initializations
    method = message.get('method')
    requests.append(method)
    if method == 'notifications/initialized':
        initialized = True
        return None
    if 'id' not in message:
        return None
    response = {'jsonrpc': '2.0', 'id': message['id']}
    if method == 'initialize':
        initializations += 1
        if scenario == 'timeout':
            time.sleep(30)
        response['result'] = {
            'protocolVersion': '2025-03-26',
            'serverInfo': {'name': 'fixture', 'version': '1'},
            'capabilities': {'tools': {}, 'resources': {}, **({'prompts': {}} if scenario == 'partial' else {})},
        }
    elif not initialized:
        response['error'] = {'code': -32600, 'message': 'not initialized'}
    elif method == 'tools/list':
        cursor = message.get('params', {}).get('cursor')
        result = {'tools': [{'name': 'second' if cursor else 'first', 'inputSchema': {'type': 'object'}, 'handshakes': initializations}]}
        if scenario in ('pages', 'repeat', 'limit'):
            if not cursor or scenario in ('repeat', 'limit'):
                result['nextCursor'] = str(int(cursor or '0') + 1) if scenario == 'limit' else 'next'
        response['result'] = result
    elif method == 'resources/list':
        response['result'] = {'resources': []}
    elif method == 'prompts/list':
        response['error'] = {'code': -32000, 'message': 'Authorization: secret'}
    else:
        response['error'] = {'code': -32601, 'message': 'unsupported'}
    return response

if mode == 'stdio':
    for line in sys.stdin:
        result = reply(json.loads(line))
        if result is not None:
            print(json.dumps(result), flush=True)
else:
    class Handler(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'
        def log_message(self, *args):
            pass
        def respond(self, status, data=b'', kind='application/json', session=False):
            self.send_response(status)
            self.send_header('Content-Type', kind)
            self.send_header('Content-Length', str(len(data)))
            if session:
                self.send_header('Mcp-Session-Id', 'fixture-session')
            self.end_headers()
            if data:
                self.wfile.write(data)
                self.wfile.flush()
        def do_GET(self):
            requests.append('GET')
            if self.path == '/stats':
                self.respond(200, json.dumps(requests).encode())
                return
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            target = 'http://localhost:1/messages' if scenario == 'crossOrigin' else '/messages'
            self.wfile.write(('event: endpoint\r\ndata: ' + target + '\r\n\r\n').encode())
            self.wfile.flush()
            try:
                while True:
                    result = events.get(timeout=20)
                    self.wfile.write(('event: message\ndata: ' + json.dumps(result) + '\n\n').encode())
                    self.wfile.flush()
            except (queue.Empty, BrokenPipeError, ConnectionResetError):
                pass
        def do_POST(self):
            message = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))))
            if scenario in ('auth', 'forbidden') and self.path != '/messages':
                self.respond(401 if scenario == 'auth' else 403)
                return
            if mode == 'legacy' and self.path != '/messages':
                self.respond(405)
                return
            if mode != 'legacy' and message.get('method') != 'initialize':
                if self.headers.get('Mcp-Session-Id') != 'fixture-session' or self.headers.get('MCP-Protocol-Version') != '2025-03-26':
                    self.respond(400)
                    return
            result = reply(message)
            if mode == 'legacy':
                self.respond(202)
                if result:
                    events.put(result)
            elif result is None:
                self.respond(202)
            elif mode == 'stream':
                self.respond(200, ('event: message\ndata: ' + json.dumps(result) + '\n\n').encode(), 'text/event-stream', True)
            else:
                self.respond(200, json.dumps(result).encode(), session=True)
        def do_DELETE(self):
            requests.append('DELETE')
            self.respond(204)
    class LocalServer(ThreadingHTTPServer):
        def server_bind(self):
            TCPServer.server_bind(self)
            self.server_name = 'localhost'
            self.server_port = self.server_address[1]
    server = LocalServer(('127.0.0.1', 0), Handler)
    print(server.server_address[1], flush=True)
    server.serve_forever()

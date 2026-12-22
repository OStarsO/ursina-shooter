# -*- coding: utf-8 -*-
"""星射击网页版本地服务：双击「启动网页版.bat」即进入。

为什么需要：网页版用 ES Modules，file:// 直开会被浏览器 CORS 拦截，
所有脚本失效。本地起一个静态服务才是正确打开方式。

用法：python web_server.py  （或双击 启动网页版.bat）
停止：关闭本窗口 / Ctrl+C
"""
import http.server
import os
import socketserver
import threading
import webbrowser

PORT = 8137
ROOT = os.path.dirname(os.path.abspath(__file__))
URL = f'http://localhost:{PORT}/index.html'

os.chdir(ROOT)


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):     # 安静模式：不刷请求日志
        pass

    def end_headers(self):
        # 本地开发用：禁止浏览器 HTTP 缓存旧页面 / 旧脚本，改完文件刷新即生效
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()


class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True

    def handle_error(self, request, client_address):
        # 浏览器提前断开（如取消大文件下载）属正常，别刷堆栈
        import sys
        exc = sys.exc_info()[1]
        if isinstance(exc, ConnectionResetError):
            return
        super().handle_error(request, client_address)


def main():
    threading.Timer(0.8, lambda: webbrowser.open(URL)).start()
    with Server(('127.0.0.1', PORT), Handler) as httpd:
        print('★ 星射击 · 网页版')
        print(f'  已启动: {URL}')
        print('  浏览器将自动打开；关闭本窗口即停止服务')
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print('\n服务已停止')


if __name__ == '__main__':
    main()

"""Запустить обе сборки DEVELOP и проверить опубликованные файлы."""
import json
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from check_portal import BASE, main as check_portal


def api(path, payload=None):
    data = json.dumps(payload).encode() if payload else None
    request = Request(BASE + "/api/v2/" + path, data=data,
                      headers={"Content-Type": "application/json", "Origin": BASE})
    with urlopen(request, timeout=30) as response:
        result = json.load(response)
    if "error" in result:
        raise RuntimeError(result["error"])
    return result


def ready():
    for _ in range(60):
        try:
            workers = api("workers")["workers"]
            builders = api("builders")["builders"]
            if len(builders) == len(workers) == 2 and all(w["connected_to"] for w in workers):
                return builders
        except URLError:
            pass
        time.sleep(3)
    raise TimeoutError("Не подключились оба воркера")


def main():
    pending = {}
    for builder in ready():
        bid = builder["builderid"]
        result = api("forceschedulers/DEVELOP", {
            "jsonrpc": "2.0", "id": 1, "method": "force",
            "params": {"builderid": bid, "username": "home", "reason": "DEVELOP"},
        })
        request = result["result"][1][str(bid)]
        pending[request] = builder["name"]
        print("Запуск", request, builder["name"], flush=True)
    while pending:
        for request, name in list(pending.items()):
            status, = api(f"buildrequests/{request}")["buildrequests"]
            if status["complete"]:
                if status["results"] != 0:
                    raise RuntimeError(f"{name}, заявка {request}: {status['results']}")
                print("Успешно", name, flush=True)
                del pending[request]
        if pending:
            time.sleep(10)
    check_portal()


if __name__ == "__main__":
    main()

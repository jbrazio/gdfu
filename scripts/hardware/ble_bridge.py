"""BlueZ GATT bridge for the hardware harness: JSON lines on stdin/stdout, one GATT client.

Requests: {"id": n, "op": "connect", "address": "AA:BB:..."} | {"op": "disconnect"} | {"op": "rssi"}
          {"op": "read", "uuid": ...} | {"op": "write", "uuid": ..., "data": hex, "response": bool}
          {"op": "subscribe", "uuid": ...} | {"op": "unsubscribe", "uuid": ...}
Replies:  {"id": n, "ok": true, "data": hex?} | {"id": n, "error": "..."}
Events:   {"event": "notify", "uuid": ..., "data": hex} | {"event": "disconnected"}
"""

import asyncio
import json
import sys

from bleak import BleakClient


async def main() -> None:
    client: BleakClient | None = None
    out_lock = asyncio.Lock()
    loop = asyncio.get_running_loop()

    async def emit(obj: dict) -> None:
        async with out_lock:
            sys.stdout.write(json.dumps(obj) + "\n")
            sys.stdout.flush()

    def on_disconnect(_client: BleakClient) -> None:
        asyncio.run_coroutine_threadsafe(emit({"event": "disconnected"}), loop)

    async def handle(req: dict) -> dict:
        nonlocal client
        op = req["op"]
        if op == "connect":
            client = BleakClient(req["address"], disconnected_callback=on_disconnect, timeout=20.0)
            await client.connect()
            return {"ok": True}
        assert client is not None, "not connected"
        if op == "disconnect":
            await client.disconnect()
            return {"ok": True}
        if op == "rssi":
            return {"ok": True, "rssi": None}
        if op == "read":
            data = await client.read_gatt_char(req["uuid"])
            return {"ok": True, "data": bytes(data).hex()}
        if op == "write":
            await client.write_gatt_char(req["uuid"], bytes.fromhex(req["data"]), response=req.get("response", True))
            return {"ok": True}
        if op == "subscribe":
            uuid = req["uuid"]

            def cb(_sender, data: bytearray, uuid=uuid) -> None:
                asyncio.ensure_future(emit({"event": "notify", "uuid": uuid, "data": bytes(data).hex()}))

            await client.start_notify(uuid, cb)
            return {"ok": True}
        if op == "unsubscribe":
            await client.stop_notify(req["uuid"])
            return {"ok": True}
        raise ValueError(f"unknown op {op}")

    reader = asyncio.StreamReader()
    await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)
    while True:
        line = await reader.readline()
        if not line:
            break
        req = json.loads(line)
        try:
            reply = await handle(req)
        except Exception as error:  # noqa: BLE001 - forwarded to the Node side
            reply = {"error": f"{type(error).__name__}: {error}"}
        reply["id"] = req.get("id")
        await emit(reply)
    if client is not None and client.is_connected:
        await client.disconnect()


if __name__ == "__main__":
    asyncio.run(main())

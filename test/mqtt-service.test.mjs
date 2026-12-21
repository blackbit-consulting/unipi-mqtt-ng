import assert from "node:assert/strict";
import {EventEmitter, once} from "node:events";
import {createServer} from "node:net";
import {test} from "node:test";
import {
    addMQTTConnectedListener,
    addMQTTMessageListener,
    removeMQTTConnectedListener,
    removeMQTTMessageListener,
    sendMQTTMessage,
    startMQTT,
    stopMQTT
} from "../dist/services/mqtt-service.js";

test("MQTT service subscribes, publishes, receives, and reconnects", {timeout: 10000}, async (t) => {
    const packets = new EventEmitter();
    const sockets = new Set();
    const server = createServer((socket) => {
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        let pending = Buffer.alloc(0);

        socket.on("data", (chunk) => {
            pending = Buffer.concat([pending, chunk]);
            while (pending.length >= 2) {
                let length = 0;
                let multiplier = 1;
                let offset = 1;
                let byte;
                do {
                    if (offset >= pending.length) return;
                    byte = pending[offset++];
                    length += (byte & 127) * multiplier;
                    multiplier *= 128;
                } while (byte & 128);
                if (pending.length < offset + length) return;

                const header = pending[0];
                const body = pending.subarray(offset, offset + length);
                pending = pending.subarray(offset + length);
                switch (header >> 4) {
                    case 1:
                        socket.write(Buffer.from([0x20, 0x02, 0x00, 0x00]));
                        packets.emit("connect", body);
                        break;
                    case 8:
                        socket.write(Buffer.from([0x90, 0x03, body[0], body[1], 0x00]));
                        packets.emit("subscribe", body);
                        break;
                    case 3:
                        packets.emit("publish", header, body);
                        break;
                    case 12:
                        socket.write(Buffer.from([0xd0, 0x00]));
                        break;
                }
            }
        });
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
        await stopMQTT();
        for (const socket of sockets) socket.destroy();
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    });

    let connections = 0;
    const connectedListener = () => connections++;
    addMQTTConnectedListener(connectedListener);
    t.after(() => removeMQTTConnectedListener(connectedListener));
    const messages = new EventEmitter();
    const messageListener = (message) => messages.emit("message", message);
    addMQTTMessageListener(messageListener);
    t.after(() => removeMQTTMessageListener(messageListener));

    const firstConnect = once(packets, "connect");
    const firstSubscribe = once(packets, "subscribe");
    await startMQTT({brokerUrl: `mqtt://127.0.0.1:${server.address().port}`, clientId: "test-client"}, "test-evok");
    const [connectPacket] = await firstConnect;
    const [subscribePacket] = await firstSubscribe;
    assert.ok(connectPacket.includes(Buffer.from("evok/test-evok/availability")));
    assert.ok(connectPacket.includes(Buffer.from("offline")));
    assert.equal(subscribePacket.subarray(4, 5).toString(), "#");
    assert.equal(connections, 1);

    const published = once(packets, "publish");
    assert.equal(await sendMQTTMessage("test/topic", {value: 42}, true), true);
    const [header, publishPacket] = await published;
    const topicLength = publishPacket.readUInt16BE(0);
    assert.equal(header & 1, 1);
    assert.equal(publishPacket.subarray(2, 2 + topicLength).toString(), "test/topic");
    assert.equal(publishPacket.subarray(2 + topicLength).toString(), '{"value":42}');

    const incoming = once(messages, "message");
    const topic = Buffer.from("test/incoming");
    const payload = Buffer.from("hello");
    const topicSize = Buffer.alloc(2);
    topicSize.writeUInt16BE(topic.length);
    const socket = [...sockets][0];
    socket.write(Buffer.concat([Buffer.from([0x30, 2 + topic.length + payload.length]), topicSize, topic, payload]));
    assert.deepEqual((await incoming)[0], {topic: "test/incoming", message: "hello"});

    const reconnected = once(packets, "subscribe");
    socket.destroy();
    await reconnected;
    assert.equal(connections, 2);
    assert.equal(await sendMQTTMessage("test/topic", "after reconnect"), true);

    await stopMQTT();
    assert.equal(await sendMQTTMessage("test/topic", "after stop"), false);
});

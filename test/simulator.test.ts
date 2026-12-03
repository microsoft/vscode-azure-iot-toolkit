// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import axios from "axios";
import * as assert from "assert";
import { DeviceItem } from "../src/Model/DeviceItem";
import { Simulator } from "../src/simulator";
import { LocalServer } from "../src/simulatorwebview/localserver";
import { Utility } from "../src/utility";

suite("Simulator Tests", () => {

    test("keeps device connection strings in the extension host", async () => {
        const originalGetConnectionString = Utility.getConnectionString;
        const originalGetFilteredDeviceList = Utility.getFilteredDeviceList;
        const originalGetDeviceConnectionString = Utility.getDeviceConnectionString;
        const simulator = Simulator.getInstance({} as any) as any;
        const originalSend = simulator.sendD2CMessageFromMultipleDevicesRepeatedly;

        try {
            (Utility as any).getConnectionString = async () => "HostName=test.azure-devices.net";
            (Utility as any).getFilteredDeviceList = async () => [{
                deviceId: "device-a",
                label: "Device A",
                connectionString: "must-not-leak",
            } as DeviceItem];
            (Utility as any).getDeviceConnectionString = async () => "must-not-leak";

            const devices = await simulator.getInputDeviceList();

            assert.deepStrictEqual(devices, [{ deviceId: "device-a", label: "Device A" }]);
            assert.strictEqual("connectionString" in devices[0], false);

            simulator.deviceConnectionStringById.clear();
            let resolvedConnectionStrings: string[] = [];
            simulator.sendD2CMessageFromMultipleDevicesRepeatedly = async (connectionStrings) => {
                resolvedConnectionStrings = connectionStrings;
            };

            await simulator.sendD2CMessage(["device-a"], "test", false, 1, 0);

            assert.deepStrictEqual(resolvedConnectionStrings, ["must-not-leak"]);
        } finally {
            (Utility as any).getConnectionString = originalGetConnectionString;
            (Utility as any).getFilteredDeviceList = originalGetFilteredDeviceList;
            (Utility as any).getDeviceConnectionString = originalGetDeviceConnectionString;
            simulator.sendD2CMessageFromMultipleDevicesRepeatedly = originalSend;
        }
    });

    test("requires the simulator request token", async () => {
        const server = new LocalServer({} as any);
        await server.startServer();

        try {
            const headers = { Origin: "vscode-webview://simulator-test" };
            const unauthorized = await axios.get(`${server.getServerUri()}/api/polling`, {
                headers,
                validateStatus: () => true,
            });
            assert.strictEqual(unauthorized.status, 403);

            const authorized = await axios.get(`${server.getServerUri()}/api/polling`, {
                headers: {
                    ...headers,
                    "X-IoT-Simulator-Token": server.getAuthToken(),
                },
                validateStatus: () => true,
            });
            assert.strictEqual(authorized.status, 200);
        } finally {
            server.stopServer();
        }
    });

    test("rejects unbounded simulator sends", async () => {
        const simulator = Simulator.getInstance({} as any) as any;
        const originalStatus = simulator.totalStatus;
        const originalSend = simulator.sendD2CMessageFromMultipleDevicesRepeatedly;

        try {
            simulator.totalStatus = undefined;
            await simulator.sendD2CMessageFromMultipleDevicesRepeatedly(
                ["not-used"],
                "test",
                false,
                1001,
                0,
            );
            assert.strictEqual(simulator.totalStatus, undefined);

            await simulator.sendD2CMessageFromMultipleDevicesRepeatedly(
                Array.from({ length: 11 }, () => "not-used"),
                "test",
                false,
                1000,
                0,
            );
            assert.strictEqual(simulator.totalStatus, undefined);

            await simulator.sendD2CMessageFromMultipleDevicesRepeatedly(
                Array.from({ length: 101 }, () => "not-used"),
                "test",
                false,
                1,
                0,
            );
            assert.strictEqual(simulator.totalStatus, undefined);

            let sendCalled = false;
            simulator.deviceConnectionStringById.clear();
            simulator.deviceConnectionStringById.set("device-a", "not-used");
            simulator.sendD2CMessageFromMultipleDevicesRepeatedly = async () => {
                sendCalled = true;
            };
            await simulator.sendD2CMessage(
                ["device-a", "device-a"],
                "test",
                false,
                1,
                0,
            );
            assert.strictEqual(sendCalled, false);
        } finally {
            simulator.totalStatus = originalStatus;
            simulator.deviceConnectionStringById.clear();
            simulator.sendD2CMessageFromMultipleDevicesRepeatedly = originalSend;
        }
    });
});

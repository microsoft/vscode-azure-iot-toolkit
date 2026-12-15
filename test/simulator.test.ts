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
        const originalGetFilteredDeviceList = Utility.getFilteredDeviceList;
        const originalGetDeviceConnectionString = Utility.getDeviceConnectionString;
        const simulator = Simulator.getInstance({} as any) as any;
        const originalSend = simulator.sendD2CMessageFromMultipleDevicesRepeatedly;
        const originalConnectionString = simulator.iotHubConnectionString;

        try {
            simulator.iotHubConnectionString = "HostName=test.azure-devices.net";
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
            (Utility as any).getFilteredDeviceList = originalGetFilteredDeviceList;
            (Utility as any).getDeviceConnectionString = originalGetDeviceConnectionString;
            simulator.sendD2CMessageFromMultipleDevicesRepeatedly = originalSend;
            simulator.iotHubConnectionString = originalConnectionString;
        }
    });

    test("ignores stale device list responses", async () => {
        const originalGetFilteredDeviceList = Utility.getFilteredDeviceList;
        const simulator = Simulator.getInstance({} as any) as any;
        const originalConnectionString = simulator.iotHubConnectionString;
        let resolveFirstRequest: (devices: DeviceItem[]) => void = () => undefined;
        const firstRequestResult = new Promise<DeviceItem[]>((resolve) => {
            resolveFirstRequest = resolve;
        });

        try {
            (Utility as any).getFilteredDeviceList = async (connectionString: string) => {
                if (connectionString.includes("hub-a")) {
                    return firstRequestResult;
                }
                return [{
                    deviceId: "shared-device",
                    label: "Hub B Device",
                    connectionString: "hub-b-device-connection-string",
                } as DeviceItem];
            };

            simulator.deviceConnectionStringById.clear();
            simulator.iotHubConnectionString = "HostName=hub-a.azure-devices.net";
            const staleRequest = simulator.getInputDeviceList();

            simulator.iotHubConnectionString = "HostName=hub-b.azure-devices.net";
            const currentDevices = await simulator.getInputDeviceList();

            resolveFirstRequest([{
                deviceId: "shared-device",
                label: "Hub A Device",
                connectionString: "hub-a-device-connection-string",
            } as DeviceItem]);
            const staleDevices = await staleRequest;

            assert.deepStrictEqual(currentDevices, [{
                deviceId: "shared-device",
                label: "Hub B Device",
            }]);
            assert.deepStrictEqual(staleDevices, []);
            assert.strictEqual(
                simulator.deviceConnectionStringById.get("shared-device"),
                "hub-b-device-connection-string",
            );
        } finally {
            (Utility as any).getFilteredDeviceList = originalGetFilteredDeviceList;
            simulator.deviceConnectionStringById.clear();
            simulator.iotHubConnectionString = originalConnectionString;
        }
    });

    test("keeps the active hub when opening another hub fails", async () => {
        const originalGetConnectionString = Utility.getConnectionString;
        const originalGetDeviceList = Utility.getDeviceList;
        const originalGetDeviceConnectionString = Utility.getDeviceConnectionString;
        const simulator = Simulator.getInstance({} as any) as any;
        const originalConnectionString = simulator.iotHubConnectionString;
        const originalSend = simulator.sendD2CMessageFromMultipleDevicesRepeatedly;
        const originalTelemetry = simulator.telemetry;
        let lookupConnectionString: string;

        try {
            simulator.iotHubConnectionString = "HostName=hub-a.azure-devices.net";
            (Utility as any).getConnectionString = async () => "HostName=hub-b.azure-devices.net";
            (Utility as any).getDeviceList = async () => {
                throw new Error("Failed to open Hub B.");
            };
            (Utility as any).getDeviceConnectionString = async (connectionString: string) => {
                lookupConnectionString = connectionString;
                return "hub-a-device-connection-string";
            };
            simulator.deviceConnectionStringById.clear();
            simulator.sendD2CMessageFromMultipleDevicesRepeatedly = async () => undefined;
            simulator.telemetry = async () => undefined;

            await simulator.launch(undefined);
            await simulator.sendD2CMessage(["device-a"], "test", false, 1, 0);

            assert.strictEqual(
                lookupConnectionString,
                "HostName=hub-a.azure-devices.net",
            );
        } finally {
            (Utility as any).getConnectionString = originalGetConnectionString;
            (Utility as any).getDeviceList = originalGetDeviceList;
            (Utility as any).getDeviceConnectionString = originalGetDeviceConnectionString;
            simulator.deviceConnectionStringById.clear();
            simulator.iotHubConnectionString = originalConnectionString;
            simulator.sendD2CMessageFromMultipleDevicesRepeatedly = originalSend;
            simulator.telemetry = originalTelemetry;
        }
    });

    test("does not switch hubs during credential lookup", async () => {
        const originalGetConnectionString = Utility.getConnectionString;
        const originalGetDeviceList = Utility.getDeviceList;
        const originalGetDeviceConnectionString = Utility.getDeviceConnectionString;
        const simulator = Simulator.getInstance({} as any) as any;
        const originalConnectionString = simulator.iotHubConnectionString;
        const originalProcessing = simulator.processing;
        const originalCloseDuration = simulator.closeDuration;
        const originalSend = simulator.sendD2CMessageFromMultipleDevicesRepeatedly;
        const originalShowWebview = simulator.showWebview;
        const originalTelemetry = simulator.telemetry;
        let resolveDeviceList: (devices: DeviceItem[]) => void = () => undefined;
        let resolveDeviceCredential: (connectionString: string) => void = () => undefined;
        let markDeviceListStarted: () => void = () => undefined;
        let markCredentialLookupStarted: () => void = () => undefined;
        const deviceListResult = new Promise<DeviceItem[]>((resolve) => {
            resolveDeviceList = resolve;
        });
        const deviceCredentialResult = new Promise<string>((resolve) => {
            resolveDeviceCredential = resolve;
        });
        const deviceListStarted = new Promise<void>((resolve) => {
            markDeviceListStarted = resolve;
        });
        const credentialLookupStarted = new Promise<void>((resolve) => {
            markCredentialLookupStarted = resolve;
        });

        try {
            simulator.iotHubConnectionString = "HostName=hub-a.azure-devices.net";
            simulator.processing = false;
            simulator.closeDuration = 0;
            simulator.deviceConnectionStringById.clear();
            (Utility as any).getConnectionString = async () => "HostName=hub-b.azure-devices.net";
            (Utility as any).getDeviceList = async () => {
                markDeviceListStarted();
                return deviceListResult;
            };
            (Utility as any).getDeviceConnectionString = async () => {
                markCredentialLookupStarted();
                return deviceCredentialResult;
            };
            simulator.sendD2CMessageFromMultipleDevicesRepeatedly = async () => undefined;
            simulator.showWebview = async () => undefined;
            simulator.telemetry = async () => undefined;

            const launch = simulator.launch(undefined);
            await deviceListStarted;
            const send = simulator.sendD2CMessage(["shared-device"], "test", false, 1, 0);
            await credentialLookupStarted;

            resolveDeviceList([]);
            await launch;
            resolveDeviceCredential("hub-a-device-connection-string");
            await send;

            assert.strictEqual(
                simulator.iotHubConnectionString,
                "HostName=hub-a.azure-devices.net",
            );
            assert.strictEqual(
                simulator.deviceConnectionStringById.get("shared-device"),
                "hub-a-device-connection-string",
            );
        } finally {
            (Utility as any).getConnectionString = originalGetConnectionString;
            (Utility as any).getDeviceList = originalGetDeviceList;
            (Utility as any).getDeviceConnectionString = originalGetDeviceConnectionString;
            simulator.deviceConnectionStringById.clear();
            simulator.iotHubConnectionString = originalConnectionString;
            simulator.processing = originalProcessing;
            simulator.closeDuration = originalCloseDuration;
            simulator.sendD2CMessageFromMultipleDevicesRepeatedly = originalSend;
            simulator.showWebview = originalShowWebview;
            simulator.telemetry = originalTelemetry;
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

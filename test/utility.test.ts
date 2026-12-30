// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as assert from "assert";
import * as vscode from "vscode";
import { Constants } from "../src/constants";
import { DeviceItem } from "../src/Model/DeviceItem";
import { Utility } from "../src/utility";
import { TestConstants } from "./constants";

suite("Utility Tests ", () => {

    test("should be able to get hostname", () => {
        const hostname = Utility.getHostName(TestConstants.IotHubConnectionString);
        assert.equal(hostname, TestConstants.IotHubHostName);
    });

    test("should be able to get postfix of hostname", () => {
        assert.equal(Utility.getPostfixFromHostName(TestConstants.IotHubHostName), "azure-devices.net");
    });

    test("should be able to get config", () => {
        const iotHubD2CMessageStringify = Utility.getConfig<boolean>(Constants.IoTHubD2CMessageStringifyKey);
        assert.equal(iotHubD2CMessageStringify, false);
    });

    test("should be able to get auto refresh enable flag", () => {
        const autoRefreshEnable = Utility.getConfig<boolean>(Constants.TreeViewAutoRefreshEnableKey);
        assert.equal(autoRefreshEnable, false);
    });

    test("should be able to get auto refresh interval", () => {
        const autoRefreshIntervalInSeconds = Utility.getConfig<boolean>(Constants.TreeViewAutoRefreshIntervalInSecondsKey);
        assert.equal(autoRefreshIntervalInSeconds, 60);
    });

    test("should be able to generate SAS Token for IoT Hub", () => {
        const sasTokenForService = Utility.generateSasTokenForService(TestConstants.IotHubConnectionString, 10);
        assert.equal(/^SharedAccessSignature sr=iot-hub-test.azure-devices.net&sig=.+&skn=iothubowner&se=.+$/.test(sasTokenForService), true);
    });

    test("should be able to generate SAS Token for Device", () => {
        const sasTokenForDevice = Utility.generateSasTokenForDevice(TestConstants.DeviceConnectionString, 10);
        assert.equal(/^SharedAccessSignature sr=iot-hub-test.azure-devices.net%2Fdevices%2Fdevice1&sig=.+&se=.+$/.test(sasTokenForDevice), true);
    });

    test("should be able to validate target condition", () => {
        assert.equal(Utility.isValidTargetCondition("*"), true);

        assert.equal(Utility.isValidTargetCondition("tags.city='Shanghai'"), true);

        assert.equal(Utility.isValidTargetCondition("properties.reported.lastStatus='200'"), true);

        assert.equal(Utility.isValidTargetCondition("deviceId='device1'"), true);

        assert.equal(Utility.isValidTargetCondition("properties.desired.lastStatus='200'"), false);

        assert.equal(Utility.isValidTargetCondition("tags.='Shanghai'"), false);

        assert.equal(Utility.isValidTargetCondition("tag.stauts='200'"), false);
    });

    test("should be able to pick a device that has a connection state", async () => {
        const originalGetFilteredDeviceList = Utility.getFilteredDeviceList;
        const device = new DeviceItem("device1", TestConstants.DeviceConnectionString, null, "Connected", null);
        (Utility as any).getFilteredDeviceList = async () => [device];

        let settled = false;
        try {
            const picked = Utility.getInputDevice(undefined, undefined, true, TestConstants.IotHubConnectionString)
                .finally(() => { settled = true; });
            const acceptUntilPicked = async () => {
                while (!settled) {
                    await new Promise((resolve) => setTimeout(resolve, 100));
                    await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
                }
            };
            const [pickedDevice] = await Promise.all([picked, acceptUntilPicked()]);
            assert.strictEqual(pickedDevice, device);
        } finally {
            settled = true;
            (Utility as any).getFilteredDeviceList = originalGetFilteredDeviceList;
        }
    });
});

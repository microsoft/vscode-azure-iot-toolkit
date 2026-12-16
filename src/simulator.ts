// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

"use strict";
import { ConnectionString } from "azure-iot-common";
import { Message } from "azure-iot-device";
import { Client } from "azure-iot-device";
import { clientFromConnectionString } from "azure-iot-device-mqtt";
import * as vscode from "vscode";
import dummyjson from "dummy-json";
import { Constants } from "./constants";
import { IoTHubResourceExplorer } from "./iotHubResourceExplorer";
import { DeviceItem } from "./Model/DeviceItem";
import { DeviceNode } from "./Nodes/DeviceNode";
import { SendStatus } from "./sendStatus";
import { SimulatorWebview } from "./simulatorwebview/simulatorwebview";
import { TelemetryClient } from "./telemetryClient";
import { Utility } from "./utility";

const MAX_DEVICES_PER_SEND = 100;
const MAX_MESSAGES_PER_DEVICE = 1000;
const MAX_TOTAL_MESSAGES = 10000;

export class Simulator {
  public static getInstance(context?: vscode.ExtensionContext) {
    if (!Simulator.instance) {
      if (!context) {
        vscode.window.showErrorMessage("Cannot initialize Send D2C Messages webview.");
      } else {
        Simulator.instance = new Simulator(context);
      }
    }
    return Simulator.instance;
  }

  private static instance: Simulator;
  private readonly context: vscode.ExtensionContext;
  private readonly outputChannel: vscode.OutputChannel;
  private iotHubConnectionString: string;
  private processing: boolean;
  private cancelToken: boolean;
  private totalStatus: SendStatus;
  private closeDuration: number;
  private deviceListRequestVersion = 0;
  private readonly deviceConnectionStringById = new Map<string, string>();
  private persistedInputs: {
    hostName: string;
    deviceIds: string[];
    numbers: string;
    interval: string;
    intervalUnit: string;
    messageBodyType: string;
    plainTextArea: string;
    dummyJsonArea: string;
    inputDeviceList: string[];
  };

  private constructor(context: vscode.ExtensionContext) {
    this.context = context;
    this.outputChannel = vscode.window.createOutputChannel(
      Constants.SimulatorOutputChannelTitle,
    );
    this.processing = false;
    this.cancelToken = false;
    this.closeDuration = 0;
    this.iotHubConnectionString = undefined;
    this.persistedInputs = {
      hostName: "",
      deviceIds: [],
      numbers: "",
      interval: "",
      intervalUnit: "",
      messageBodyType: "",
      plainTextArea: "",
      dummyJsonArea: "",
      inputDeviceList: [],
    };
  }

  public async selectIoTHub() {
    const _IoTHubResourceExplorer = new IoTHubResourceExplorer(
      this.outputChannel,
    );
    await _IoTHubResourceExplorer.selectIoTHub();
  }

  public async getInputDeviceList(): Promise<{ deviceId: string; label: string }[]> {
    const requestVersion = ++this.deviceListRequestVersion;
    const iotHubConnectionString = this.iotHubConnectionString;
    const devices = await Utility.getFilteredDeviceList(iotHubConnectionString, false);
    if (requestVersion !== this.deviceListRequestVersion ||
      iotHubConnectionString !== this.iotHubConnectionString) {
      return [];
    }
    this.deviceConnectionStringById.clear();
    return devices.map((device) => {
      this.deviceConnectionStringById.set(device.deviceId, device.connectionString);
      return {
        deviceId: device.deviceId,
        label: device.label,
      };
    });
  }

  public isProcessing(): boolean {
    return this.processing || this.closeDuration > 0;
  }

  public async cancel() {
    if (this.processing) {
      this.cancelToken = true;
    }
  }

  public async telemetry(eventName: string, result: boolean, properties?: { [key: string]: string | number; }) {
    if (eventName === Constants.SimulatorLaunchEvent) {
      await TelemetryClient.sendEvent(eventName, {
        Result: result ? "Success" : "Fail",
        [Constants.errorProperties.Message]: result ? undefined : String(properties.error),
        QuitWhenProcessing: this.isProcessing() ? "True" : "False",
      }, this.iotHubConnectionString);
    } else if (eventName === Constants.SimulatorSendEvent) {
      if (result) {
        await TelemetryClient.sendEvent(eventName, {
          Result: "Success",
          DeviceNumber: String(properties.devices),
          IterationsPerDevice: "" + properties.numbers,
          Interval: "" + properties.interval,
          MessageBodyType: "" + properties.messageBodyType,
        }, this.iotHubConnectionString);
      } else {
        await TelemetryClient.sendEvent(eventName, {
          Result: "Fail",
          [Constants.errorProperties.Message]: "" + properties.reason,
        }, this.iotHubConnectionString);
      }
    } else if (eventName === Constants.SimulatorCloseEvent) {
        await TelemetryClient.sendEvent(eventName, {
          Result: result ? "Success" : "Fail",
          IsReload: String(properties.reload),
          QuitWhenProcessing: this.isProcessing() ? "True" : "False",
        }, this.iotHubConnectionString);
    }
  }

  public async launch(deviceItem: DeviceItem): Promise<void> {
    const deviceIds = [];
    if (this.isProcessing()) {
      this.closeDuration = 3500;
      await this.showWebview(false);
      this.telemetry(Constants.SimulatorLaunchEvent, true);
      await this.delay(this.closeDuration);
      this.closeDuration = 0;
    } else {
      const iotHubConnectionString = await Utility.getConnectionString(
        Constants.IotHubConnectionStringKey,
        Constants.IotHubConnectionStringTitle,
        true,
      );
      if (deviceItem) {
        const hostName = ConnectionString.parse(iotHubConnectionString)
          .HostName;
        const hostNamePersisted = this.persistedInputs.hostName;
        deviceIds.push(deviceItem.deviceId);
        const deviceIdsPersisted = this.persistedInputs.deviceIds;
        if (this.isProcessing()) {
          return;
        }
        this.iotHubConnectionString = iotHubConnectionString;
        this.deviceConnectionStringById.clear();
        this.deviceConnectionStringById.set(
          deviceItem.deviceId,
          deviceItem.connectionString,
        );
        await this.showWebview(
          hostName !== hostNamePersisted ||
            deviceIds !== deviceIdsPersisted,
          hostName,
          deviceIds,
        );
        this.telemetry(Constants.SimulatorLaunchEvent, true);
      } else {
        // Exit when no connection string found or the connection string is invalid.
        if (!iotHubConnectionString) {
          const errorMessage = "Failed to launch Send D2C Messages webview: No IoT Hub Connection String Found.";
          vscode.window.showErrorMessage(errorMessage);
          this.telemetry(Constants.SimulatorLaunchEvent, false, {
            error: errorMessage,
          });
          return;
        }
        try {
          const deviceList: vscode.TreeItem[] = await Utility.getDeviceList(iotHubConnectionString, Constants.ExtensionContext);
          deviceList.map((item) => new DeviceNode(item as DeviceItem));
        } catch (err) {
          vscode.window.showErrorMessage("Failed to launch Send D2C Messages webview: " + err.message);
          this.telemetry(Constants.SimulatorLaunchEvent, false, {
            error: "Failed to launch Send D2C Messages webview: " + err.message,
          });
          return;
        }
        const hostName = ConnectionString.parse(iotHubConnectionString)
          .HostName;
        const hostNamePersisted = this.persistedInputs.hostName;
        const deviceIdsPersisted = this.persistedInputs.deviceIds;
        if (this.isProcessing()) {
          return;
        }
        this.iotHubConnectionString = iotHubConnectionString;
        this.deviceConnectionStringById.clear();
        await this.showWebview(
          hostName !== hostNamePersisted ||
            deviceIdsPersisted.length !== 0,
          hostName,
          deviceIds,
        );
        this.telemetry(Constants.SimulatorLaunchEvent, true);
      }
      vscode.commands.executeCommand("azure-iot-toolkit.refresh");
    }
  }

  public async sendD2CMessage(
    deviceIds: string[],
    template: string,
    isTemplate: boolean,
    numbers: number,
    interval: number,
  ) {
    if (!this.processing) {
      this.processing = true;
      try {
        const hasDuplicateDeviceIds = Array.isArray(deviceIds) &&
          new Set(deviceIds).size !== deviceIds.length;
        if (!Array.isArray(deviceIds) ||
          deviceIds.length === 0 ||
          deviceIds.length > MAX_DEVICES_PER_SEND ||
          deviceIds.some((deviceId) => typeof deviceId !== "string") ||
          hasDuplicateDeviceIds) {
          this.output("Invalid Operation.");
          return;
        }
        const total = deviceIds.length * numbers;
        if (!Number.isSafeInteger(numbers) ||
          numbers <= 0 ||
          numbers > MAX_MESSAGES_PER_DEVICE ||
          !Number.isSafeInteger(total) ||
          total > MAX_TOTAL_MESSAGES ||
          !Number.isFinite(interval) ||
          interval < 0) {
          this.output(
            `Invalid Operation. Send at most ${MAX_MESSAGES_PER_DEVICE} messages per device and ${MAX_TOTAL_MESSAGES} messages total.`,
          );
          return;
        }
        this.totalStatus = new SendStatus("Total", total);
        const iotHubConnectionString = this.iotHubConnectionString;
        const deviceConnectionStrings: string[] = [];
        for (const deviceId of deviceIds) {
          let deviceConnectionString = this.deviceConnectionStringById.get(deviceId);
          if (!deviceConnectionString) {
            try {
              deviceConnectionString = await Utility.getDeviceConnectionString(
                iotHubConnectionString,
                deviceId,
              );
            } catch (err) {
              const message = `Failed to retrieve credentials for device '${deviceId}': ${err.message}`;
              this.output(message);
              vscode.window.showErrorMessage(message);
              return;
            }
            if (iotHubConnectionString !== this.iotHubConnectionString) {
              this.output("Device information is stale. Reopen the simulator and try again.");
              return;
            }
            this.deviceConnectionStringById.set(deviceId, deviceConnectionString);
          }
          if (this.cancelToken) {
            this.output("User aborted.");
            return;
          }
          if (!deviceConnectionString) {
            this.output("Device information is stale. Reopen the simulator and try again.");
            return;
          }
          deviceConnectionStrings.push(deviceConnectionString);
        }
        await this.sendD2CMessageFromMultipleDevicesRepeatedly(
          deviceConnectionStrings,
          template,
          isTemplate,
          numbers,
          interval,
        );
      } catch (error) {
        this.output(`Failed to send messages: ${error.message}`);
        vscode.window.showErrorMessage(
          `Failed to send D2C messages: ${error.message}`,
        );
        throw error;
      } finally {
        this.processing = false;
        this.cancelToken = false;
      }
    } else {
      vscode.window.showErrorMessage(
        "A previous sending D2C messages operation is in progress, please wait or cancel it.",
      );
    }
  }

  public getStatus(): SendStatus {
    return this.totalStatus;
  }

  public persistInputs(persistedInputs) {
    this.persistedInputs = persistedInputs;
  }

  public getPersistedInputs() {
    return this.persistedInputs;
  }

  private setPreSelectedHostName(hostName: string) {
    this.persistedInputs.hostName = hostName;
  }

  private setPreSelectedDeviceIds(deviceIds: string[]) {
    this.persistedInputs.deviceIds = deviceIds;
  }

  private async showWebview(
    forceReload: boolean,
    hostName?: string,
    deviceIds?: string[],
  ): Promise<void> {
    const simulatorwebview = SimulatorWebview.getInstance(this.context);
    if (hostName) {
      await this.setPreSelectedHostName(hostName);
    }
    if (deviceIds) {
      await this.setPreSelectedDeviceIds(deviceIds);
    }
    await simulatorwebview.showWebview(forceReload);
    return;
  }

  private output(message: string) {
    this.outputChannel.appendLine(
      `[${new Date().toLocaleTimeString("en-US")}] ${message}`,
    );
  }

  private sendEventDoneCallback(
    status: SendStatus,
    totalStatus: SendStatus,
  ) {
    return async (err) => {
      if (err) {
        await status.addFailed();
        await totalStatus.addFailed();
      } else {
        await status.addSucceed();
        await totalStatus.addSucceed();
      }
    };
  }

  private sendD2CMessageCore(
    client: Client,
    message: any,
    status: SendStatus,
    totalStatus: SendStatus,
  ) {
    const stringify = Utility.getConfig<boolean>(
      Constants.IoTHubD2CMessageStringifyKey,
    );
    const payload = stringify ? JSON.stringify(message) : message;
    const msg = new Message(payload);
    // default to utf-8 encoding
    msg.contentEncoding = "utf-8";
    // Routing endpoints parse the body according to this content type.
    if (Utility.isJsonString(payload)) {
      msg.contentType = "application/json";
    }

    client.sendEvent(
      msg,
      this.sendEventDoneCallback(
        status,
        totalStatus,
      ),
    );
  }

  private async delay(milliSecond: number) {
    return new Promise((resolve) => setTimeout(resolve, milliSecond));
  }

  private async cancellableDelay(milliSecond: number) {
    while (milliSecond > 1000) {
      await this.delay(1000);
      if (this.cancelToken) {
        return;
      } else {
        milliSecond -= 1000;
      }
    }
    if (milliSecond > 0) {
      await this.delay(milliSecond);
    }
  }

  private async sendD2CMessageFromMultipleDevicesRepeatedly(
    deviceConnectionStrings: string[],
    template: string,
    isTemplate: boolean,
    numbers: number,
    interval: number,
  ) {
    const deviceCount = deviceConnectionStrings.length;
    const total = deviceCount * numbers;
    if (deviceCount <= 0 ||
      deviceCount > MAX_DEVICES_PER_SEND ||
      !Number.isSafeInteger(numbers) ||
      numbers <= 0 ||
      numbers > MAX_MESSAGES_PER_DEVICE ||
      !Number.isSafeInteger(total) ||
      total > MAX_TOTAL_MESSAGES ||
      !Number.isFinite(interval) ||
      interval < 0) {
      this.output(
        `Invalid Operation. Send at most ${MAX_MESSAGES_PER_DEVICE} messages per device and ${MAX_TOTAL_MESSAGES} messages total.`,
      );
      return;
    }
    if (deviceConnectionStrings.some((connectionString) =>
      !connectionString || !Utility.hasDeviceSharedAccessKey(connectionString))) {
      throw new Error(
        "D2C simulation requires a device with a symmetric key.",
      );
    }
    const startTime = new Date();
    this.output(
      `Start sending messages from ${deviceCount} device(s) to IoT Hub.`,
    );
    const clients: Client[] = [];
    const statuses: SendStatus[] = [];
    const ids: number[] = [];
    this.totalStatus = new SendStatus("Total", total);
    try {
      for (let i = 0; i < deviceCount; i++) {
        if (this.cancelToken) {
          break;
        }
        clients.push(
          await clientFromConnectionString(deviceConnectionStrings[i]),
        );
        statuses.push(
          new SendStatus(
            ConnectionString.parse(deviceConnectionStrings[i]).DeviceId,
            numbers,
          ),
        );
        ids.push(i);
      }
      for (let i = 0; i < numbers; i++) {
        if (this.cancelToken) {
          break;
        }
        for (const j of ids) {
          const generatedMessage = isTemplate
            ? dummyjson.parse(template)
            : template;
          this.sendD2CMessageCore(
            clients[j],
            generatedMessage,
            statuses[j],
            this.totalStatus,
          );
        }
        await this.totalStatus.addSent(deviceCount);
        if (i < numbers - 1) {
          await this.cancellableDelay(interval);
        }
      }
      const endTime = new Date();
      this.output(
        this.cancelToken ? `User aborted.` : `All device(s) finished sending in ${(endTime.getTime() - startTime.getTime()) /
        1000} second(s).`,
      );
      while (
        !this.cancelToken &&
        await this.totalStatus.sum() !== await this.totalStatus.getTotal()
      ) {
        await this.delay(500);
      }
    } finally {
      await Promise.all(clients.map(async (client) => {
        try {
          await client.close();
        } catch (error) {
          this.output(`Failed to close device client: ${error?.message ?? String(error)}`);
        }
      }));
    }
    this.output(
      `${await this.totalStatus.getSucceed()} succeeded, and ${await this.totalStatus.getFailed()} failed.`,
    );
  }
}

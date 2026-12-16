// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

"use strict";
import * as vscode from "vscode";
import {
    AzExtTreeDataProvider, AzExtTreeItem, createAzExtOutputChannel,
    IActionContext, registerCommand, registerUIExtensionVariables,
} from "@microsoft/vscode-azext-utils";
import { AzureDpsExplorer } from "./azureDpsExplorer";
import { AzureIoTExplorer } from "./azureIoTExplorer";
import { Constants, DistributedSettingUpdateType } from "./constants";
import { CredentialStore } from "./credentialStore";
import { DeviceTree } from "./deviceTree";
import { Executor } from "./executor";
import { DeviceNode } from "./Nodes/DeviceNode";
import { DpsAccountTreeItem } from "./Nodes/DPS/DpsAccountTreeItem";
import { DpsEnrollmentTreeItem } from "./Nodes/DPS/DpsEnrollmentTreeItems";
import { DpsResourceTreeItem } from "./Nodes/DPS/DpsResourceTreeItem";
import { CustomEndpointItemNode } from "./Nodes/Endpoints/CustomEndpointItemNode";
import { EventHubItemNode } from "./Nodes/Endpoints/EventHubItemNode";
import { EventStreamItemNode } from "./Nodes/Endpoints/EventStreamItemNode";
import { INode } from "./Nodes/INode";
import { IoTHubAccountTreeItem } from "./Nodes/IoTHub/IoTHubAccountTreeItem";
import { IoTHubResourceTreeItem } from "./Nodes/IoTHub/IoTHubResourceTreeItem";
import { ModuleItemNode } from "./Nodes/ModuleItemNode";
import { ModuleLabelNode } from "./Nodes/ModuleLabelNode";
import { DeviceTwinCodeLensProvider } from "./providers/deviceTwinCodeLensProvider";
import { ModuleTwinCodeLensProvider } from "./providers/moduleTwinCodeLensProvider";
import { TelemetryClient } from "./telemetryClient";
import { Utility } from "./utility";
import {
    createFabricEventStreamEndpoint,
    ICreatedFabricEventStreamEndpoint,
    updateFabricEventStreamEndpoint,
} from "./messageEndpoint/fabricEventStreamCommands";
import { createMessageRoute, deleteMessageRoute, offerRouteForEndpoint, updateMessageRoute } from "./messageRoute/messageRouteCommands";
import { RouteItemNode } from "./Nodes/Routes/RouteItemNode";
import {
    IMessagePayloadFormatTarget,
    resetMessagePayloadFormat,
    setMessagePayloadFormat,
} from "./messageEndpoint/messagePayloadFormatCommands";
import { SemanticModelCommands } from "./semanticModels/commands";
import {
    RegistryDeviceTreeItem,
    RegistryDevicesTreeItem,
    SchemaRegistriesTreeItem,
    SchemaRegistryTreeItem,
    SchemasTreeItem,
    SchemaTreeItem,
    SchemaVersionTreeItem,
    SemanticModelsAccountTreeItem,
} from "./semanticModels/treeItems";

const AZ_EXT_REFRESH_COMMANDS = [
    "azure-iot-hub.refresh",
    "azure-iot-dps.refresh",
    "azure-iot-semantic-models.refresh",
];

async function refreshAllTreeViews(): Promise<void> {
    await vscode.commands.executeCommand("azure-iot-toolkit.refresh");
    for (const command of AZ_EXT_REFRESH_COMMANDS) {
        try {
            await vscode.commands.executeCommand(command);
        } catch (error) {
            TelemetryClient.sendEvent(Constants.IoTHubAIRefreshTreeAfterSignInFailedEvent, {
                Command: command,
                [Constants.errorProperties.Message]: error?.message,
            });
        }
    }
}

export function activate(context: vscode.ExtensionContext) {
    Constants.initialize(context);
    CredentialStore.initialize(context);
    TelemetryClient.initialize(context);
    TelemetryClient.sendEvent("extensionActivated");

    // Register Azure sign-in command (replaces azure-account.login)
    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.signInToAzure", async () => {
        try {
            const session = await vscode.authentication.getSession("microsoft", ["https://management.azure.com/.default"], { createIfNone: true });
            if (!session) {
                return;
            }
        } catch (error) {
            if (error instanceof vscode.CancellationError) {
                return;
            }
            throw error;
        }
        await refreshAllTreeViews();
    }));

    const { azureIoTExplorer, deviceTree } = initializeTreeView(context);

    azureIoTExplorer.checkAndShowWelcomePage();

    context.subscriptions.push(vscode.languages.registerCodeLensProvider({ pattern: `**/${Constants.ModuleTwinJosnFileName}` }, new ModuleTwinCodeLensProvider()));
    context.subscriptions.push(vscode.languages.registerCodeLensProvider({ pattern: `**/${Constants.DeviceTwinJosnFileName}` }, new DeviceTwinCodeLensProvider()));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.refresh", (element) => {
        deviceTree.refresh(element);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.setIoTHubConnectionString", () => {
        deviceTree.setIoTHubConnectionString();
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.getDevice", async (deviceNode: DeviceNode) => {
        return azureIoTExplorer.getDevice(deviceNode ? deviceNode.deviceItem : undefined);
    }));

    const sendD2CMessage = vscode.commands.registerCommand("azure-iot-toolkit.sendD2CMessage", async (deviceNode: DeviceNode) => {
        await azureIoTExplorer.showSimulatorWebview(deviceNode ? deviceNode.deviceItem : undefined);
    });

    const startMonitorIoTHubMessage = vscode.commands.registerCommand("azure-iot-toolkit.startMonitorIoTHubMessage", (deviceNode: DeviceNode) => {
        azureIoTExplorer.startMonitorIoTHubMessage(deviceNode ? deviceNode.deviceItem : undefined);
    });

    const stopMonitorIoTHubMessage = vscode.commands.registerCommand("azure-iot-toolkit.stopMonitorIoTHubMessage", () => {
        azureIoTExplorer.stopMonitorIoTHubMessage();
    });

    const sendC2DMessage = vscode.commands.registerCommand("azure-iot-toolkit.sendC2DMessage", (deviceNode: DeviceNode) => {
        azureIoTExplorer.sendC2DMessage(deviceNode ? deviceNode.deviceItem : undefined);
    });

    const startMonitorC2DMessage = vscode.commands.registerCommand("azure-iot-toolkit.startMonitorC2DMessage", async (deviceNode: DeviceNode) => {
        await azureIoTExplorer.startMonitorC2DMessage(deviceNode ? deviceNode.deviceItem : undefined);
    });

    const stopMonitorC2DMessage = vscode.commands.registerCommand("azure-iot-toolkit.stopMonitorC2DMessage", () => {
        azureIoTExplorer.stopMonitorC2DMessage();
    });

    const listDevice = vscode.commands.registerCommand("azure-iot-toolkit.listDevice", () => {
        azureIoTExplorer.listDevice();
    });

    const createDevice = vscode.commands.registerCommand("azure-iot-toolkit.createDevice", async () => {
        return azureIoTExplorer.createDevice();
    });

    const deleteDevice = vscode.commands.registerCommand("azure-iot-toolkit.deleteDevice", async (deviceNode: DeviceNode) => {
        await azureIoTExplorer.deleteDevice(deviceNode ? deviceNode.deviceItem : undefined);
    });

    const invokeDeviceMethod = vscode.commands.registerCommand("azure-iot-toolkit.invokeDeviceMethod", (deviceNode: DeviceNode) => {
        azureIoTExplorer.invokeDeviceDirectMethod(deviceNode ? deviceNode.deviceItem : undefined);
    });

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.invokeModuleDirectMethod", (moduleItemNode: ModuleItemNode) => {
        azureIoTExplorer.invokeModuleDirectMethod(moduleItemNode ? moduleItemNode.moduleItem : undefined);
    }));

    const getDeviceTwin = vscode.commands.registerCommand("azure-iot-toolkit.getDeviceTwin", (deviceNode: DeviceNode) => {
        azureIoTExplorer.getDeviceTwin(deviceNode ? deviceNode.deviceItem : undefined);
    });

    const updateDistributedTracingSetting = vscode.commands.registerCommand("azure-iot-toolkit.updateDistributedTracingSetting", (node) => {
        // Todo: Determine why the parameter is not null when triggered from context menu of custom panel
        // https://github.com/microsoft/vscode/issues/94872
        azureIoTExplorer.updateDistributedTracingSetting(node);
    });

    const editDistributedTracingMode = vscode.commands.registerCommand("azure-iot-toolkit.editDistributedTracingMode", (node) => {
        azureIoTExplorer.updateDistributedTracingSetting(node, DistributedSettingUpdateType.OnlyMode);
    });

    const editDistributedTracingSamplingRate = vscode.commands.registerCommand("azure-iot-toolkit.editDistributedTracingSamplingRate", (node) => {
        azureIoTExplorer.updateDistributedTracingSetting(node, DistributedSettingUpdateType.OnlySamplingRate);
    });

    const updateDeviceTwin = vscode.commands.registerCommand("azure-iot-toolkit.updateDeviceTwin", () => {
        azureIoTExplorer.updateDeviceTwin();
    });

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.createIoTHub", () => {
        azureIoTExplorer.createIoTHub();
    }));

    const selectIoTHub = vscode.commands.registerCommand("azure-iot-toolkit.selectIoTHub", () => {
        azureIoTExplorer.selectIoTHub();
    });

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.clearIoTHubConnectionString", async () => {
        await CredentialStore.deletePassword(Constants.IotHubConnectionStringKey);
        await CredentialStore.deletePassword(Constants.IotHubEventHubConnectionStringKey);
        await Utility.deleteIoTHubInfo();
        deviceTree.refresh(undefined);
        vscode.window.showInformationMessage("IoT Hub connection string has been cleared.");
        TelemetryClient.sendEvent("General.ClearConnectionString");
    }));

    const copyIoTHubConnectionString = vscode.commands.registerCommand("azure-iot-toolkit.copyIoTHubConnectionString", async () => {
        await azureIoTExplorer.copyIoTHubConnectionString();
    });

    const copyDeviceConnectionString = vscode.commands.registerCommand("azure-iot-toolkit.copyDeviceConnectionString", async (deviceNode: DeviceNode) => {
        await azureIoTExplorer.copyDeviceConnectionString(deviceNode ? deviceNode.deviceItem : undefined);
    });

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.createEdgeDevice", async () => {
        await azureIoTExplorer.createDevice(true);
    }));

    const createDeployment = vscode.commands.registerCommand("azure-iot-toolkit.createDeployment", (input) => {
        azureIoTExplorer.createDeployment(input);
    });

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.createDeploymentAtScale", (fileUri) => {
        azureIoTExplorer.createDeploymentAtScale(fileUri);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.getModuleTwin", async (moduleItemNode: ModuleItemNode) => {
        await azureIoTExplorer.getModuleTwin(moduleItemNode ? moduleItemNode.moduleItem : undefined);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.updateModuleTwin", async () => {
        await azureIoTExplorer.updateModuleTwin();
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.generateSasTokenForIotHub", () => {
        azureIoTExplorer.generateSasTokenForIotHub();
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.generateSasTokenForDevice", async (deviceNode: DeviceNode) => {
        await azureIoTExplorer.generateSasTokenForDevice(deviceNode ? deviceNode.deviceItem : undefined);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.showWelcomePage", () => {
        TelemetryClient.sendEvent(Constants.IoTHubAIShowWelcomePagetEvent, { trigger: "manual" });
        azureIoTExplorer.showWelcomePage();
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.generateCode", async (deviceNode: DeviceNode) => {
        await azureIoTExplorer.generateCode(deviceNode ? deviceNode.deviceItem : undefined);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.createModule", (moduleLabelNode: ModuleLabelNode) => {
        azureIoTExplorer.createModule(moduleLabelNode ? moduleLabelNode.deviceNode : undefined);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.deleteModule", (moduleItemNode: ModuleItemNode) => {
        azureIoTExplorer.deleteModule(moduleItemNode);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.getModule", (moduleItemNode: ModuleItemNode) => {
        azureIoTExplorer.getModule(moduleItemNode ? moduleItemNode.moduleItem : undefined);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.copyModuleConnectionString", async (moduleItemNode: ModuleItemNode) => {
        await azureIoTExplorer.copyModuleConnectionString(moduleItemNode ? moduleItemNode.moduleItem : undefined);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.startMonitorCustomEventHubEndpoint", async (eventHubItemNode: EventHubItemNode) => {
        await azureIoTExplorer.startMonitorCustomEventHubEndpoint(eventHubItemNode ? eventHubItemNode.eventHubItem : undefined);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.stopMonitorCustomEventHubEndpoint", () => {
        azureIoTExplorer.stopMonitorCustomEventHubEndpoint();
    }));

    context.subscriptions.push(vscode.commands.registerCommand("azure-iot-toolkit.startMonitorIoTHubMessageWithAbbreviation", () => {
        TelemetryClient.sendEvent(Constants.IoTHubAIStartMonitorEvent, { entry: "built-in-events" });
        vscode.commands.executeCommand("azure-iot-toolkit.startMonitorIoTHubMessage");
    }));

    vscode.workspace.onDidChangeTextDocument((event) => azureIoTExplorer.replaceConnectionString(event));

    context.subscriptions.push(vscode.window.onDidCloseTerminal((closedTerminal: vscode.Terminal) => {
        Executor.onDidCloseTerminal(closedTerminal);
    }));

    context.subscriptions.push(sendD2CMessage);
    context.subscriptions.push(startMonitorIoTHubMessage);
    context.subscriptions.push(stopMonitorIoTHubMessage);
    context.subscriptions.push(sendC2DMessage);
    context.subscriptions.push(startMonitorC2DMessage);
    context.subscriptions.push(stopMonitorC2DMessage);
    context.subscriptions.push(listDevice);
    context.subscriptions.push(createDevice);
    context.subscriptions.push(deleteDevice);
    context.subscriptions.push(invokeDeviceMethod);
    context.subscriptions.push(getDeviceTwin);
    context.subscriptions.push(updateDeviceTwin);
    context.subscriptions.push(selectIoTHub);
    context.subscriptions.push(copyIoTHubConnectionString);
    context.subscriptions.push(copyDeviceConnectionString);
    context.subscriptions.push(createDeployment);
    context.subscriptions.push(updateDistributedTracingSetting);
    context.subscriptions.push(editDistributedTracingMode);
    context.subscriptions.push(editDistributedTracingSamplingRate);

    return { azureIoTExplorer };
}

export function deactivate() {
}

function initializeTreeView(context: vscode.ExtensionContext) {
    const outputChannel = createAzExtOutputChannel("Azure IoT Hub", "azure-iot-toolkit");

    const uiExtensionVariables = {
        context,
        outputChannel,
    };
    registerUIExtensionVariables(uiExtensionVariables);

    activateDps(context, outputChannel);
    activateSemanticModels(context, outputChannel);
    const azureIoTExplorer = activateIoTHub(context, outputChannel);

    const deviceTree = new DeviceTree(context);
    vscode.window.registerTreeDataProvider("iotHubDevices", deviceTree);

    return { azureIoTExplorer, deviceTree };
}

function activateDps(context: vscode.ExtensionContext, outputChannel: vscode.OutputChannel) {
    const dpsTreeItem = new DpsAccountTreeItem(undefined);
    const dpsExtTreeDataProvider = new AzExtTreeDataProvider(dpsTreeItem, "azure-iot-dps.loadMore");

    context.subscriptions.push(dpsTreeItem as any);
    context.subscriptions.push(vscode.window.createTreeView("iotDpsExplorer", { treeDataProvider: dpsExtTreeDataProvider, showCollapseAll: true }));

    const azureDpsExplorer = new AzureDpsExplorer(outputChannel, dpsExtTreeDataProvider);

    registerCommand("azure-iot-dps.viewProperties", async (actionContext: IActionContext, node?: DpsResourceTreeItem) => {
        await azureDpsExplorer.viewProperties(actionContext, node);
    });
    registerCommand("azure-iot-dps.loadMore", async (actionContext: IActionContext, node: AzExtTreeItem) => {
        await azureDpsExplorer.loadMore(actionContext, node);
    });
    registerCommand("azure-iot-dps.refresh", async (actionContext: IActionContext, node: AzExtTreeItem) => {
        await azureDpsExplorer.refresh(actionContext, node);
    });
    registerCommand("azure-iot-dps.signInForDataAccess", async (actionContext: IActionContext) => {
        await azureDpsExplorer.signInForDataAccess(actionContext);
    });
    registerCommand("azure-iot-dps.viewEnrollmentProperties", async (
        _actionContext: IActionContext,
        node?: DpsEnrollmentTreeItem,
    ) => {
        await azureDpsExplorer.viewEnrollmentProperties(requireNode(node, "DPS enrollment"));
    });
    registerCommand("azure-iot-dps.assignThingModel", async (
        actionContext: IActionContext,
        node?: DpsEnrollmentTreeItem,
    ) => {
        const target = requireNode(node, "DPS enrollment");
        await azureDpsExplorer.assignThingModel(target);
        await azureDpsExplorer.refresh(actionContext, target.parent);
    });
    registerCommand("azure-iot-dps.removeThingModel", async (
        actionContext: IActionContext,
        node?: DpsEnrollmentTreeItem,
    ) => {
        const target = requireNode(node, "DPS enrollment");
        await azureDpsExplorer.removeThingModel(target);
        await azureDpsExplorer.refresh(actionContext, target.parent);
    });
    registerCommand("azure-iot-dps.copyThingModel", async (
        _actionContext: IActionContext,
        node?: DpsEnrollmentTreeItem,
    ) => {
        await azureDpsExplorer.copyThingModel(requireNode(node, "DPS enrollment"));
    });
}

function activateSemanticModels(context: vscode.ExtensionContext, outputChannel: vscode.OutputChannel): void {
    const root = new SemanticModelsAccountTreeItem(undefined);
    const provider = new AzExtTreeDataProvider(root, "azure-iot-semantic-models.loadMore");
    const commands = new SemanticModelCommands(outputChannel);

    context.subscriptions.push(root);
    context.subscriptions.push(vscode.window.createTreeView(
        "iotSemanticModelsExplorer",
        { treeDataProvider: provider, showCollapseAll: true },
    ));

    registerCommand("azure-iot-semantic-models.loadMore", async (
        actionContext: IActionContext,
        node: AzExtTreeItem,
    ) => provider.loadMore(node, actionContext));
    registerCommand("azure-iot-semantic-models.refresh", async (
        actionContext: IActionContext,
        node?: AzExtTreeItem,
    ) => provider.refresh(actionContext, node));

    registerCommand("azure-iot-semantic-models.createSchemaRegistry", async (
        actionContext: IActionContext,
        node?: SchemaRegistriesTreeItem,
    ) => {
        const target = requireNode(node, "Schema Registries");
        await commands.createSchemaRegistry(target);
        await provider.refresh(actionContext, target);
    });
    registerCommand("azure-iot-semantic-models.viewSchemaRegistry", async (
        _actionContext: IActionContext,
        node?: SchemaRegistryTreeItem,
    ) => commands.viewSchemaRegistry(requireNode(node, "Schema Registry")));
    registerCommand("azure-iot-semantic-models.updateSchemaRegistry", async (
        actionContext: IActionContext,
        node?: SchemaRegistryTreeItem,
    ) => {
        const target = requireNode(node, "Schema Registry");
        await commands.updateSchemaRegistry(target);
        await provider.refresh(actionContext, target.parent);
    });
    registerCommand("azure-iot-semantic-models.deleteSchemaRegistry", async (
        actionContext: IActionContext,
        node?: SchemaRegistryTreeItem,
    ) => {
        const target = requireNode(node, "Schema Registry");
        await commands.deleteSchemaRegistry(target);
        await provider.refresh(actionContext, target.parent);
    });

    registerCommand("azure-iot-semantic-models.createSchema", async (
        actionContext: IActionContext,
        node?: SchemasTreeItem,
    ) => {
        const target = requireNode(node, "Schemas");
        await commands.createSchema(target);
        await provider.refresh(actionContext, target);
    });
    registerCommand("azure-iot-semantic-models.viewSchema", async (
        _actionContext: IActionContext,
        node?: SchemaTreeItem,
    ) => commands.viewSchema(requireNode(node, "Schema")));
    registerCommand("azure-iot-semantic-models.deleteSchema", async (
        actionContext: IActionContext,
        node?: SchemaTreeItem,
    ) => {
        const target = requireNode(node, "Schema");
        await commands.deleteSchema(target);
        await provider.refresh(actionContext, target.parent);
    });

    registerCommand("azure-iot-semantic-models.createSchemaVersion", async (
        actionContext: IActionContext,
        node?: SchemaTreeItem,
    ) => {
        const target = requireNode(node, "Schema");
        await commands.createSchemaVersion(target);
        await provider.refresh(actionContext, target);
    });
    registerCommand("azure-iot-semantic-models.viewSchemaVersion", async (
        _actionContext: IActionContext,
        node?: SchemaVersionTreeItem,
    ) => commands.viewSchemaVersion(requireNode(node, "Schema Version")));
    registerCommand("azure-iot-semantic-models.openSchemaVersionContent", async (
        _actionContext: IActionContext,
        node?: SchemaVersionTreeItem,
    ) => commands.openSchemaVersionContent(requireNode(node, "Schema Version")));
    registerCommand("azure-iot-semantic-models.saveSchemaVersionContent", async (
        _actionContext: IActionContext,
        node?: SchemaVersionTreeItem,
    ) => commands.saveSchemaVersionContent(requireNode(node, "Schema Version")));
    registerCommand("azure-iot-semantic-models.copySchemaVersionResourceId", async (
        _actionContext: IActionContext,
        node?: SchemaVersionTreeItem,
    ) => commands.copySchemaVersionResourceId(requireNode(node, "Schema Version")));
    registerCommand("azure-iot-semantic-models.deleteSchemaVersion", async (
        actionContext: IActionContext,
        node?: SchemaVersionTreeItem,
    ) => {
        const target = requireNode(node, "Schema Version");
        await commands.deleteSchemaVersion(target);
        await provider.refresh(actionContext, target.parent);
    });

    registerCommand("azure-iot-semantic-models.createRegistryDevice", async (
        actionContext: IActionContext,
        node?: RegistryDevicesTreeItem,
    ) => {
        const target = requireNode(node, "Registry Devices");
        await commands.createRegistryDevice(target);
        await provider.refresh(actionContext, target);
    });
    registerCommand("azure-iot-semantic-models.viewRegistryDevice", async (
        _actionContext: IActionContext,
        node?: RegistryDeviceTreeItem,
    ) => commands.viewRegistryDevice(requireNode(node, "Registry Device")));
    registerCommand("azure-iot-semantic-models.assignRegistryDeviceThingModel", async (
        actionContext: IActionContext,
        node?: RegistryDeviceTreeItem,
    ) => {
        const target = requireNode(node, "Registry Device");
        await commands.assignRegistryDeviceThingModel(target);
        await provider.refresh(actionContext, target.parent);
    });
    registerCommand("azure-iot-semantic-models.removeRegistryDeviceThingModel", async (
        actionContext: IActionContext,
        node?: RegistryDeviceTreeItem,
    ) => {
        const target = requireNode(node, "Registry Device");
        await commands.removeRegistryDeviceThingModel(target);
        await provider.refresh(actionContext, target.parent);
    });
    registerCommand("azure-iot-semantic-models.copyRegistryDeviceThingModel", async (
        _actionContext: IActionContext,
        node?: RegistryDeviceTreeItem,
    ) => commands.copyRegistryDeviceThingModel(requireNode(node, "Registry Device")));
}

function getEventStreamNodeName(node?: INode): string | undefined {
    return node instanceof EventStreamItemNode ? node.name : undefined;
}

function getRouteNodeName(node?: INode): string | undefined {
    return node instanceof RouteItemNode ? node.name : undefined;
}

function getMessagePayloadFormatTarget(node?: INode): IMessagePayloadFormatTarget {
    if (node instanceof EventHubItemNode ||
        node instanceof EventStreamItemNode ||
        node instanceof CustomEndpointItemNode) {
        return node;
    }
    throw new Error("Select a custom endpoint first.");
}

function activateIoTHub(context: vscode.ExtensionContext, outputChannel: vscode.OutputChannel) {
    const iotHubTreeItem = new IoTHubAccountTreeItem(undefined);
    const iotHubExtTreeDataProvider = new AzExtTreeDataProvider(iotHubTreeItem, "azure-iot-hub.loadMore");

    const azureIoTExplorer = new AzureIoTExplorer(outputChannel, context, iotHubExtTreeDataProvider);

    context.subscriptions.push(iotHubTreeItem);
    context.subscriptions.push(vscode.window.createTreeView("iotHubExplorer", { treeDataProvider: iotHubExtTreeDataProvider, showCollapseAll: true }));

    registerCommand("azure-iot-hub.setIoTHub", async (actionContext: IActionContext, node?: IoTHubResourceTreeItem) => {
        await azureIoTExplorer.setIoTHub(actionContext, node);
    });

    registerCommand("azure-iot-hub.loadMore", async (actionContext: IActionContext, node: AzExtTreeItem) => {
        await iotHubExtTreeDataProvider.loadMore(node, actionContext);
    });

    registerCommand("azure-iot-hub.refresh", async (actionContext: IActionContext, node: AzExtTreeItem) => {
        await iotHubExtTreeDataProvider.refresh(actionContext);
    });

    registerCommand("azure-iot-hub.createFabricEventStreamEndpoint", async () => {
        let createdEndpoint: ICreatedFabricEventStreamEndpoint;
        try {
            createdEndpoint = await createFabricEventStreamEndpoint(outputChannel);
            TelemetryClient.sendOutcome(Constants.IoTHubAICreateFabricEventStreamEndpointEvent);
        } catch (error) {
            TelemetryClient.sendOutcome(Constants.IoTHubAICreateFabricEventStreamEndpointEvent, error);
            throw error;
        }
        vscode.commands.executeCommand("azure-iot-toolkit.refresh");
        await offerRouteForEndpoint(outputChannel, createdEndpoint.endpointName, createdEndpoint.selectedHub);
        vscode.commands.executeCommand("azure-iot-toolkit.refresh");
    });

    registerCommand("azure-iot-hub.updateFabricEventStreamEndpoint", async (actionContext: IActionContext, node?: INode) => {
        try {
            await updateFabricEventStreamEndpoint(outputChannel, getEventStreamNodeName(node));
            TelemetryClient.sendOutcome(Constants.IoTHubAIUpdateFabricEventStreamEndpointEvent);
        } catch (error) {
            TelemetryClient.sendOutcome(Constants.IoTHubAIUpdateFabricEventStreamEndpointEvent, error);
            throw error;
        }
        vscode.commands.executeCommand("azure-iot-toolkit.refresh");
    });

    registerCommand("azure-iot-hub.setMessagePayloadFormat", async (
        _actionContext: IActionContext,
        node?: INode,
    ) => {
        await setMessagePayloadFormat(outputChannel, getMessagePayloadFormatTarget(node));
        vscode.commands.executeCommand("azure-iot-toolkit.refresh");
    });

    registerCommand("azure-iot-hub.resetMessagePayloadFormat", async (
        _actionContext: IActionContext,
        node?: INode,
    ) => {
        await resetMessagePayloadFormat(outputChannel, getMessagePayloadFormatTarget(node));
        vscode.commands.executeCommand("azure-iot-toolkit.refresh");
    });

    const messageRouteCommands: Array<[string, string, (name?: string) => Promise<void>]> = [
        ["createMessageRoute", Constants.IoTHubAICreateMessageRouteEvent, () => createMessageRoute(outputChannel)],
        ["updateMessageRoute", Constants.IoTHubAIUpdateMessageRouteEvent, (name) => updateMessageRoute(outputChannel, name)],
        ["deleteMessageRoute", Constants.IoTHubAIDeleteMessageRouteEvent, (name) => deleteMessageRoute(outputChannel, name)],
    ];

    for (const [commandSuffix, telemetryEvent, handler] of messageRouteCommands) {
        registerCommand(`azure-iot-hub.${commandSuffix}`, async (actionContext: IActionContext, node?: INode) => {
            try {
                await handler(getRouteNodeName(node));
                TelemetryClient.sendOutcome(telemetryEvent);
            } catch (error) {
                TelemetryClient.sendOutcome(telemetryEvent, error);
                throw error;
            }
            vscode.commands.executeCommand("azure-iot-toolkit.refresh");
        });
    }

    return azureIoTExplorer;
}

function requireNode<T>(node: T | undefined, label: string): T {
    if (!node) {
        throw new Error(`Select a ${label} first.`);
    }
    return node;
}

// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { ensureLoggedIn, getCredential } from "../../azureAuth";
import { Constants } from "../../constants";
import { getSelectedHub } from "../../messageEndpoint/hubRouting";
import { ARM_SCOPE } from "../../semanticModels/constants";
import { TelemetryClient } from "../../telemetryClient";
import { Utility } from "../../utility";
import { CommandNode } from "../CommandNode";
import { INode } from "../INode";
import { BuiltInEndpointLabelNode } from "./BuiltInEndpointLabelNode";
import { CustomEndpointLabelNode } from "./CustomEndpointLabelNode";
import { EventHubLabelNode } from "./EventHubLabelNode";
import { EventStreamLabelNode } from "./EventStreamLabelNode";

export class EndpointsLabelNode implements INode {
    constructor() {
    }

    public getTreeItem(): vscode.TreeItem {
        return {
            label: "Endpoints",
            collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
            contextValue: "endpoints-label",
        };
    }

    public async getChildren(): Promise<INode[]> {
        TelemetryClient.sendEvent(Constants.IoTHubAILoadEndpointsTreeStartEvent);

        try {
            const subscriptionId = Constants.ExtensionContext.globalState.get<string>(Constants.StateKeySubsID);
            if (!subscriptionId || !(await ensureLoggedIn([ARM_SCOPE], false))) {
                return [this.getSelectIoTHubCommandNode()];
            }

            const targetId = Constants.ExtensionContext.globalState.get<string>(
                Constants.StateKeyIoTHubID,
            );
            if (!targetId) {
                return [this.getSelectIoTHubCommandNode()];
            }

            const resourceGroupName = Utility.getResourceGroupNameFromId(targetId);
            const hubName = targetId.split("/").pop();
            if (!resourceGroupName || !hubName) {
                return [this.getSelectIoTHubCommandNode()];
            }

            const credential = getCredential();
            let iothub;
            try {
                iothub = (await getSelectedHub(false)).hub;
            } catch (err) {
                const statusCode = typeof err === "object" && err !== null && "statusCode" in err
                    ? (err as { statusCode?: number }).statusCode
                    : undefined;
                if (statusCode === 404) {
                    return [this.getSelectIoTHubCommandNode()];
                }
                throw err;
            }
            TelemetryClient.sendEvent(Constants.IoTHubAILoadEndpointsTreeDoneEvent, { Result: "Success" });

            if (!iothub) {
                return [this.getSelectIoTHubCommandNode()];
            }

            const endpoints = iothub.properties?.routing?.endpoints ?? {};
            return [new BuiltInEndpointLabelNode(),
                new EventHubLabelNode(credential, subscriptionId, endpoints.eventHubs ?? []),
                new CustomEndpointLabelNode("Service Bus queue", "serviceBusQueues", endpoints.serviceBusQueues ?? []),
                new CustomEndpointLabelNode("Service Bus topic", "serviceBusTopics", endpoints.serviceBusTopics ?? []),
                new CustomEndpointLabelNode("Blob storage", "storageContainers", endpoints.storageContainers ?? []),
                new CustomEndpointLabelNode(
                    "Cosmos DB SQL containers",
                    "cosmosDBSqlContainers",
                    endpoints.cosmosDBSqlContainers ?? [],
                ),
                new EventStreamLabelNode(endpoints.eventStreams ?? [])];
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            TelemetryClient.sendEvent(Constants.IoTHubAILoadEndpointsTreeDoneEvent, { Result: "Fail", [Constants.errorProperties.Message]: message });
            return Utility.getErrorMessageTreeItems("endpoints", message);
        }
    }

    private getSelectIoTHubCommandNode(): CommandNode {
        return new CommandNode("-> Please select an IoT Hub", "azure-iot-toolkit.selectIoTHub");
    }
}

// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as vscode from "vscode";
import {
    MessagePayloadFormat,
    SemanticEndpointCollection,
    SemanticEventStreamEndpoint,
} from "../../semanticModels/models";
import { INode } from "../INode";

export class EventStreamItemNode implements INode {
    public readonly endpointCollection: SemanticEndpointCollection = "eventStreams";

    constructor(private eventStream: SemanticEventStreamEndpoint) {
    }

    public get name(): string {
        return this.eventStream.name;
    }

    public get messagePayloadFormat(): MessagePayloadFormat | undefined {
        return this.eventStream.messagePayloadFormat;
    }

    public getTreeItem(): vscode.TreeItem {
        const treeItem = new vscode.TreeItem(this.eventStream.name);
        treeItem.contextValue = "event-stream";
        treeItem.description = [
            this.eventStream.entityPath,
            this.eventStream.messagePayloadFormat ?
                `Message format: ${this.eventStream.messagePayloadFormat}` :
                undefined,
        ].filter(Boolean).join(" - ");
        treeItem.tooltip = [
            `Endpoint URI: ${this.eventStream.endpointUri ?? ""}`,
            `Entity path: ${this.eventStream.entityPath ?? ""}`,
            `Workspace ID: ${this.eventStream.workspaceId ?? ""}`,
            `Event stream ID: ${this.eventStream.eventStreamId ?? ""}`,
            `Source ID: ${this.eventStream.sourceId ?? ""}`,
            `Message format: ${this.eventStream.messagePayloadFormat ?? "None"}`,
        ].join("\n");
        return treeItem;
    }

    public getChildren(): INode[] {
        return [];
    }
}

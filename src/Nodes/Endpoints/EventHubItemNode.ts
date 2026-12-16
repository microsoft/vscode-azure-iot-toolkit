// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { EventHubItem } from "../../Model/EventHubItem";
import { MessagePayloadFormat, SemanticEndpointCollection } from "../../semanticModels/models";
import { INode } from "../INode";

export class EventHubItemNode implements INode {
    public readonly endpointCollection: SemanticEndpointCollection = "eventHubs";

    constructor(public eventHubItem: EventHubItem) {
    }

    public get name(): string {
        return this.eventHubItem.eventHubProperty.name;
    }

    public get messagePayloadFormat(): MessagePayloadFormat | undefined {
        return this.eventHubItem.eventHubProperty.messagePayloadFormat;
    }

    public getTreeItem(): vscode.TreeItem {
        return this.eventHubItem;
    }

    public getChildren(): INode[] {
        return [];
    }
}

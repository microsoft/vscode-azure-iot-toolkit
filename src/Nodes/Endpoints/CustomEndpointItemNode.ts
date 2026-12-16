// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as vscode from "vscode";
import {
    IMessagePayloadFormatProperties,
    SemanticEndpointCollection,
} from "../../semanticModels/models";
import { INode } from "../INode";

export class CustomEndpointItemNode implements INode {
    constructor(
        private endpoint: { name: string } & IMessagePayloadFormatProperties,
        public readonly endpointCollection: SemanticEndpointCollection,
    ) {
    }

    public get name(): string {
        return this.endpoint.name;
    }

    public get messagePayloadFormat() {
        return this.endpoint.messagePayloadFormat;
    }

    public getTreeItem(): vscode.TreeItem {
        const item = new vscode.TreeItem(this.endpoint.name);
        item.contextValue = "custom-endpoint";
        item.description = this.endpoint.messagePayloadFormat ?
            `Message format: ${this.endpoint.messagePayloadFormat}` :
            undefined;
        item.tooltip = `Message format: ${this.endpoint.messagePayloadFormat ?? "None"}`;
        return item;
    }

    public getChildren(): INode[] {
        return [];
    }
}

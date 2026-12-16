// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import { TokenCredential } from "@azure/core-auth";
import { TreeItem } from "vscode";
import { SemanticEventHubEndpoint } from "../semanticModels/models";

export class EventHubItem extends TreeItem {
    constructor(
        public readonly credential: TokenCredential,
        public readonly subscriptionId: string,
        public readonly eventHubProperty: SemanticEventHubEndpoint) {
        super(eventHubProperty.name);
        this.contextValue = "event-hub";
        this.description = eventHubProperty.messagePayloadFormat ?
            `Message format: ${eventHubProperty.messagePayloadFormat}` :
            undefined;
        this.tooltip = `Message format: ${eventHubProperty.messagePayloadFormat ?? "None"}`;
    }
}

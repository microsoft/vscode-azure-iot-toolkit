// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import { ensureLoggedIn, getCredential } from "../azureAuth";
import { withProgress } from "../common/ui";
import { Constants } from "../constants";
import { ARM_SCOPE } from "../semanticModels/constants";
import { HubRoutingClient } from "../semanticModels/hubRoutingClient";
import {
    SemanticIotHubDescription,
    SemanticRoutingProperties,
} from "../semanticModels/models";
import { Utility } from "../utility";

const NO_HUB_SELECTED_MSG = "Select an IoT Hub first.";

export interface ISelectedHub {
    client: HubRoutingClient;
    hub: SemanticIotHubDescription;
    resourceId: string;
    subscriptionId: string;
    resourceGroupName: string;
    hubName: string;
}

export function getCustomEndpointNames(hub: SemanticIotHubDescription): string[] {
    const endpoints = hub?.properties?.routing?.endpoints;
    return [
        ...(endpoints?.eventHubs ?? []),
        ...(endpoints?.serviceBusQueues ?? []),
        ...(endpoints?.serviceBusTopics ?? []),
        ...(endpoints?.storageContainers ?? []),
        ...(endpoints?.cosmosDBSqlContainers ?? []),
        ...(endpoints?.eventStreams ?? []),
    ].map((endpoint) => endpoint.name);
}

export async function getSelectedHub(allowInteractive = true): Promise<ISelectedHub> {
    if (!(await ensureLoggedIn([ARM_SCOPE], allowInteractive))) {
        throw new Error("Sign in to Azure first.");
    }

    const subscriptionId = Constants.ExtensionContext.globalState.get<string>(Constants.StateKeySubsID);
    const hubId = Constants.ExtensionContext.globalState.get<string>(Constants.StateKeyIoTHubID);
    if (!subscriptionId || !hubId) {
        throw new Error(NO_HUB_SELECTED_MSG);
    }

    const resourceGroupName = Utility.getResourceGroupNameFromId(hubId);
    const hubName = hubId.split("/").pop();
    if (!resourceGroupName || !hubName) {
        throw new Error(NO_HUB_SELECTED_MSG);
    }

    const client = new HubRoutingClient(getCredential());
    const hub = await client.getHub(hubId);

    return {
        client,
        hub,
        resourceId: hubId,
        subscriptionId,
        resourceGroupName,
        hubName,
    };
}

export async function refreshSelectedHub(selected: ISelectedHub): Promise<ISelectedHub> {
    const hub = await selected.client.getHub(selected.resourceId);
    return { ...selected, hub };
}

/** Uses the latest hub etag to reject concurrent routing updates. */
export async function updateHubRouting(
    selected: ISelectedHub,
    title: string,
    mutate: (routing: SemanticRoutingProperties) => void,
): Promise<void> {
    await withProgress(title, async () => {
        const hub = await selected.client.getHub(selected.resourceId);
        hub.properties = hub.properties ?? {};
        hub.properties.routing = hub.properties.routing ?? {};
        mutate(hub.properties.routing);
        await selected.client.updateHub(hub);
    });
}

export function validateRoutingName(value: string, label: string): string | undefined {
    if (!value) {
        return `${label} name is required.`;
    }
    if (value.length > 64) {
        return `${label} name can be up to 64 characters.`;
    }
    if (!/^[A-Za-z0-9._-]+$/.test(value)) {
        return `${label} name can use only letters, numbers, periods, underscores, and hyphens.`;
    }
    return undefined;
}

export function equalsIgnoreCase(left: string | undefined, right: string | undefined): boolean {
    return (left ?? "").toLowerCase() === (right ?? "").toLowerCase();
}

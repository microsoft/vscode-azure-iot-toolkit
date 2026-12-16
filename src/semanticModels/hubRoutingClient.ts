// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import { TokenCredential } from "@azure/core-auth";
import { ARM_SCOPE, IOTHUB_API_VERSION, PUBLIC_ARM_ENDPOINT } from "./constants";
import { SemanticIotHubDescription } from "./models";
import { SemanticRestClient } from "./restClient";

export class HubRoutingClient {
    private readonly rest: SemanticRestClient;

    constructor(credential: TokenCredential) {
        this.rest = new SemanticRestClient(PUBLIC_ARM_ENDPOINT, credential, ARM_SCOPE);
    }
    public async getHub(resourceId: string): Promise<SemanticIotHubDescription> {
        return (await this.rest.request<SemanticIotHubDescription>("GET", resourceId, {
            apiVersion: IOTHUB_API_VERSION,
        })).body;
    }

    public updateHub(hub: SemanticIotHubDescription): Promise<SemanticIotHubDescription> {
        if (!hub.id) {
            throw new Error("The selected IoT Hub does not have a resource ID.");
        }
        if (!hub.etag) {
            throw new Error("The selected IoT Hub did not return an ETag.");
        }
        return this.rest.requestArmOperation("PUT", hub.id, {
            apiVersion: IOTHUB_API_VERSION,
            body: hubDescriptionForWrite(hub),
            headers: { "If-Match": hub.etag },
        });
    }
}

export function hubDescriptionForWrite(hub: SemanticIotHubDescription): Record<string, unknown> {
    const source = clone(hub) as Record<string, any>;
    const body: Record<string, any> = {};
    for (const key of ["location", "tags", "sku"]) {
        if (source[key] !== undefined) {
            body[key] = source[key];
        }
    }

    if (source.identity !== undefined) {
        body.identity = {
            type: source.identity?.type,
            ...(source.identity?.userAssignedIdentities ? {
                userAssignedIdentities: Object.fromEntries(
                    Object.keys(source.identity.userAssignedIdentities).map((resourceId) => [resourceId, {}]),
                ),
            } : {}),
        };
    }

    if (body.sku) {
        delete body.sku.tier;
    }

    const properties = source.properties ?? {};
    for (const key of [
        "deviceRegistry",
        "deviceRegistryNamespace",
        "deviceRegistryNamespaces",
        "provisioningState",
        "state",
        "hostName",
        "deviceHostName",
        "serviceHostName",
        "locations",
        "iotHubDetails",
        "privateEndpointConnections",
        "minTlsVersionMigration",
    ]) {
        delete properties[key];
    }

    for (const endpoint of Object.values(properties.eventHubEndpoints ?? {}) as Array<Record<string, unknown>>) {
        delete endpoint.endpoint;
        delete endpoint.path;
        delete endpoint.partitionIds;
    }

    const routingEndpoints = properties.routing?.endpoints;
    for (const endpoint of routingEndpoints?.eventStreams ?? []) {
        delete endpoint.id;
    }
    for (const endpoint of routingEndpoints?.cosmosDBSqlContainers ?? []) {
        delete endpoint.id;
    }
    if (properties.rootCertificate) {
        delete properties.rootCertificate.lastUpdatedTimeUtc;
    }

    body.properties = properties;
    return body;
}

function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value));
}

// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import {
    IotHubDescription,
    RouteProperties,
    RoutingCosmosDBSqlApiProperties,
    RoutingEndpoints,
    RoutingEventHubProperties,
    RoutingEventStreamProperties,
    RoutingProperties,
    RoutingServiceBusQueueEndpointProperties,
    RoutingServiceBusTopicEndpointProperties,
    RoutingStorageContainerProperties,
} from "@azure/arm-iothub";

export interface IArmResource<TProperties = unknown> {
    id: string;
    name: string;
    type?: string;
    location?: string;
    etag?: string;
    tags?: Record<string, string>;
    identity?: IManagedIdentity;
    properties?: TProperties;
}

export interface IManagedIdentity {
    type?: string;
    principalId?: string;
    tenantId?: string;
    userAssignedIdentities?: Record<string, {
        clientId?: string;
        principalId?: string;
    }>;
}

export interface IOutboundIdentity {
    type: "SystemAssigned" | "UserAssigned";
    userAssignedIdentity?: string;
}

export interface ISchemaRegistryProperties {
    namespace: string;
    storageAccountContainerUrl: string;
    displayName?: string;
    description?: string;
    outboundIdentity?: IOutboundIdentity;
    provisioningState?: string;
    uuid?: string;
}

export interface ISchemaProperties {
    schemaType: string;
    format: string;
    displayName?: string;
    description?: string;
    tags?: Record<string, string>;
    provisioningState?: string;
    uuid?: string;
}

export interface ISchemaVersionProperties {
    schemaContent: string;
    description?: string;
    hash?: string;
    provisioningState?: string;
    uuid?: string;
}

export interface INamespaceProperties {
    provisioningState?: string;
}

export interface IRegistryDeviceProperties {
    enablementState?: string;
    externalDeviceId?: string;
    manufacturer?: string;
    model?: string;
    hardwareRevision?: string;
    softwareRevision?: string;
    deviceTypeRefs?: string[];
    provisioningState?: string;
}

export type SchemaRegistryResource = IArmResource<ISchemaRegistryProperties>;
export type SchemaResource = IArmResource<ISchemaProperties>;
export type SchemaVersionResource = IArmResource<ISchemaVersionProperties>;
export type NamespaceResource = IArmResource<INamespaceProperties>;
export type RegistryDeviceResource = IArmResource<IRegistryDeviceProperties>;

export interface IPagedResult<T> {
    value: T[];
    nextLink?: string;
}

export interface IDpsEnrollmentRecord {
    registrationId?: string;
    enrollmentGroupId?: string;
    etag?: string;
    attestation?: {
        type?: string;
        symmetricKey?: {
            primaryKey?: string;
            secondaryKey?: string;
        };
        [key: string]: unknown;
    };
    deviceTypeRefs?: string[];
    initialTwin?: Record<string, unknown>;
    optionalDeviceInformation?: Record<string, unknown>;
    [key: string]: unknown;
}

export type DpsEnrollmentKind = "enrollments" | "enrollmentGroups";

export type MessagePayloadFormat = "None" | "DOObservationV1";

export interface IMessagePayloadFormatProperties {
    messagePayloadFormat?: MessagePayloadFormat;
}

export type SemanticEventHubEndpoint = RoutingEventHubProperties & IMessagePayloadFormatProperties;
export type SemanticServiceBusQueueEndpoint = RoutingServiceBusQueueEndpointProperties & IMessagePayloadFormatProperties;
export type SemanticServiceBusTopicEndpoint = RoutingServiceBusTopicEndpointProperties & IMessagePayloadFormatProperties;
export type SemanticStorageEndpoint = RoutingStorageContainerProperties & IMessagePayloadFormatProperties;
export type SemanticCosmosEndpoint = RoutingCosmosDBSqlApiProperties & IMessagePayloadFormatProperties;
export type SemanticEventStreamEndpoint = RoutingEventStreamProperties & IMessagePayloadFormatProperties;

export interface SemanticRoutingEndpoints extends RoutingEndpoints {
    eventHubs?: SemanticEventHubEndpoint[];
    serviceBusQueues?: SemanticServiceBusQueueEndpoint[];
    serviceBusTopics?: SemanticServiceBusTopicEndpoint[];
    storageContainers?: SemanticStorageEndpoint[];
    cosmosDBSqlContainers?: SemanticCosmosEndpoint[];
    eventStreams?: SemanticEventStreamEndpoint[];
}

export interface SemanticRouteProperties extends RouteProperties {
    dataSchema?: string;
}

export interface SemanticRoutingProperties extends RoutingProperties {
    endpoints?: SemanticRoutingEndpoints;
    routes?: SemanticRouteProperties[];
}

export type SemanticIotHubDescription = IotHubDescription & {
    properties?: IotHubDescription["properties"] & {
        routing?: SemanticRoutingProperties;
    };
};

export type SemanticEndpointCollection = keyof Pick<
    SemanticRoutingEndpoints,
    "eventHubs" | "serviceBusQueues" | "serviceBusTopics" |
    "storageContainers" | "cosmosDBSqlContainers" | "eventStreams"
>;

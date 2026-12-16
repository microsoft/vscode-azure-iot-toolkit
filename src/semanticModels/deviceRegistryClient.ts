// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import { TokenCredential } from "@azure/core-auth";
import {
    IManagedIdentity,
    IOutboundIdentity,
    IPagedResult,
    NamespaceResource,
    RegistryDeviceResource,
    SchemaRegistryResource,
    SchemaResource,
    SchemaVersionResource,
} from "./models";
import { ADR_API_VERSION, ARM_SCOPE, getAdrArmEndpoint } from "./constants";
import { SemanticRestClient } from "./restClient";

export interface ICreateSchemaRegistryInput {
    resourceGroupName: string;
    name: string;
    location: string;
    namespace: string;
    storageAccountContainerUrl: string;
    displayName?: string;
    description?: string;
    tags?: Record<string, string>;
    outboundIdentity?: IOutboundIdentity;
    identity?: IManagedIdentity;
}
export interface ICreateSchemaInput {
    name: string;
    schemaType: string;
    format: string;
    displayName?: string;
    description?: string;
    tags?: Record<string, string>;
}

export interface ICreateRegistryDeviceInput {
    name: string;
    location: string;
    enablementState: "Enabled" | "Disabled";
    externalDeviceId?: string;
    manufacturer?: string;
    model?: string;
    hardwareRevision?: string;
    softwareRevision?: string;
    deviceTypeRef?: string;
    tags?: Record<string, string>;
}

export class DeviceRegistryClient {
    private readonly rest: SemanticRestClient;

    constructor(
        private readonly subscriptionId: string,
        credential: TokenCredential,
    ) {
        this.rest = new SemanticRestClient(getAdrArmEndpoint(), credential, ARM_SCOPE);
    }

    public listSchemaRegistries(): Promise<SchemaRegistryResource[]> {
        return this.listAll<SchemaRegistryResource>(
            `/subscriptions/${encodeURIComponent(this.subscriptionId)}/providers/Microsoft.DeviceRegistry/schemaRegistries`,
        );
    }

    public getSchemaRegistry(id: string): Promise<SchemaRegistryResource> {
        return this.get<SchemaRegistryResource>(id);
    }

    public createSchemaRegistry(input: ICreateSchemaRegistryInput): Promise<SchemaRegistryResource> {
        const path = `/subscriptions/${encodeURIComponent(this.subscriptionId)}` +
            `/resourceGroups/${encodeURIComponent(input.resourceGroupName)}` +
            `/providers/Microsoft.DeviceRegistry/schemaRegistries/${encodeURIComponent(input.name)}`;
        const properties: Record<string, unknown> = {
            namespace: input.namespace,
            storageAccountContainerUrl: input.storageAccountContainerUrl,
        };
        if (input.displayName) {
            properties.displayName = input.displayName;
        }
        if (input.description) {
            properties.description = input.description;
        }
        if (input.outboundIdentity) {
            properties.outboundIdentity = input.outboundIdentity;
        }
        return this.rest.requestArmOperation("PUT", path, {
            apiVersion: ADR_API_VERSION,
            body: {
                location: input.location,
                identity: input.identity,
                tags: input.tags,
                properties,
            },
        });
    }

    public updateSchemaRegistry(
        id: string,
        patch: Record<string, unknown>,
    ): Promise<SchemaRegistryResource> {
        return this.rest.requestArmOperation("PATCH", id, {
            apiVersion: ADR_API_VERSION,
            body: patch,
        });
    }

    public deleteSchemaRegistry(id: string): Promise<void> {
        return this.rest.requestArmOperation("DELETE", id, { apiVersion: ADR_API_VERSION });
    }

    public listSchemas(registryId: string): Promise<SchemaResource[]> {
        return this.listAll<SchemaResource>(`${registryId}/schemas`);
    }

    public createSchema(registryId: string, input: ICreateSchemaInput): Promise<SchemaResource> {
        return this.rest.requestArmOperation("PUT", `${registryId}/schemas/${encodeURIComponent(input.name)}`, {
            apiVersion: ADR_API_VERSION,
            body: {
                properties: {
                    schemaType: input.schemaType,
                    format: input.format,
                    displayName: input.displayName,
                    description: input.description,
                    tags: input.tags,
                },
            },
        });
    }

    public getSchema(id: string): Promise<SchemaResource> {
        return this.get<SchemaResource>(id);
    }

    public deleteSchema(id: string): Promise<void> {
        return this.rest.requestArmOperation("DELETE", id, { apiVersion: ADR_API_VERSION });
    }

    public listSchemaVersions(schemaId: string): Promise<SchemaVersionResource[]> {
        return this.listAll<SchemaVersionResource>(`${schemaId}/schemaVersions`);
    }

    public createSchemaVersion(
        schemaId: string,
        version: string,
        schemaContent: string,
        description?: string,
    ): Promise<SchemaVersionResource> {
        validateSchemaVersionName(version);
        return this.rest.requestArmOperation("PUT", `${schemaId}/schemaVersions/${encodeURIComponent(version)}`, {
            apiVersion: ADR_API_VERSION,
            body: {
                properties: {
                    schemaContent,
                    description,
                },
            },
        });
    }

    public getSchemaVersion(id: string): Promise<SchemaVersionResource> {
        return this.get<SchemaVersionResource>(id);
    }

    public deleteSchemaVersion(id: string): Promise<void> {
        return this.rest.requestArmOperation("DELETE", id, { apiVersion: ADR_API_VERSION });
    }

    public listNamespaces(): Promise<NamespaceResource[]> {
        return this.listAll<NamespaceResource>(
            `/subscriptions/${encodeURIComponent(this.subscriptionId)}/providers/Microsoft.DeviceRegistry/namespaces`,
        );
    }

    public async listRegistryDevicesPage(
        namespaceId: string,
        nextLink?: string,
    ): Promise<IPagedResult<RegistryDeviceResource>> {
        const page = (await this.rest.request<IPagedResult<RegistryDeviceResource>>(
            "GET",
            nextLink ?? `${namespaceId}/registryDevices`,
            { apiVersion: ADR_API_VERSION },
        )).body;

        return {
            value: page.value ?? [],
            nextLink: page.nextLink,
        };
    }

    public createRegistryDevice(
        namespaceId: string,
        input: ICreateRegistryDeviceInput,
    ): Promise<RegistryDeviceResource> {
        const properties: Record<string, unknown> = {
            enablementState: input.enablementState,
        };
        for (const [name, value] of Object.entries({
            externalDeviceId: input.externalDeviceId,
            manufacturer: input.manufacturer,
            model: input.model,
            hardwareRevision: input.hardwareRevision,
            softwareRevision: input.softwareRevision,
        })) {
            if (value) {
                properties[name] = value;
            }
        }
        if (input.deviceTypeRef) {
            properties.deviceTypeRefs = [input.deviceTypeRef];
        }
        return this.rest.requestArmOperation("PUT", `${namespaceId}/registryDevices/${encodeURIComponent(input.name)}`, {
            apiVersion: ADR_API_VERSION,
            body: {
                location: input.location,
                tags: input.tags,
                properties,
            },
        });
    }

    public getRegistryDevice(id: string): Promise<RegistryDeviceResource> {
        return this.get<RegistryDeviceResource>(id);
    }

    public updateRegistryDeviceTypeRefs(id: string, refs: string[]): Promise<RegistryDeviceResource> {
        return this.rest.requestArmOperation("PATCH", id, {
            apiVersion: ADR_API_VERSION,
            body: {
                properties: {
                    deviceTypeRefs: refs,
                },
            },
        });
    }

    private async get<T>(id: string): Promise<T> {
        return (await this.rest.request<T>("GET", id, { apiVersion: ADR_API_VERSION })).body;
    }

    private async listAll<T>(path: string): Promise<T[]> {
        const result: T[] = [];
        let nextLink: string | undefined = path;
        const seen = new Set<string>();
        while (nextLink) {
            if (seen.has(nextLink)) {
                throw new Error("Device Registry returned a repeated nextLink.");
            }
            seen.add(nextLink);
            const page = (await this.rest.request<IPagedResult<T>>("GET", nextLink, {
                apiVersion: ADR_API_VERSION,
            })).body;
            result.push(...(page.value ?? []));
            nextLink = page.nextLink;
        }
        return result;
    }
}

export function validateSchemaVersionName(version: string): string | undefined {
    return /^[0-9]{1,10}$/.test(version) ? undefined : "Version must contain 1 to 10 numeric characters.";
}

export function buildManagedIdentity(
    systemAssigned: boolean | undefined,
    userAssignedIdentityIds: string[] | undefined,
): IManagedIdentity | undefined {
    if (systemAssigned === undefined && userAssignedIdentityIds === undefined) {
        return undefined;
    }

    const identities = new Map<string, string>();
    for (const resourceId of userAssignedIdentityIds ?? []) {
        validateUserAssignedIdentityResourceId(resourceId);
        identities.set(resourceId.replace(/\/+$/, "").toLowerCase(), resourceId.replace(/\/+$/, ""));
    }

    let type: string;
    if (systemAssigned && identities.size > 0) {
        type = "SystemAssigned,UserAssigned";
    } else if (systemAssigned) {
        type = "SystemAssigned";
    } else if (identities.size > 0) {
        type = "UserAssigned";
    } else {
        type = "None";
    }

    return {
        type,
        ...(identities.size > 0 ? {
            userAssignedIdentities: Object.fromEntries(
                [...identities.values()].map((resourceId) => [resourceId, {}]),
            ),
        } : {}),
    };
}

export function reconcileSchemaRegistryIdentity(
    identity: IManagedIdentity | undefined,
    outboundIdentity: IOutboundIdentity | undefined,
    allowAttachment: boolean,
): IManagedIdentity | undefined {
    if (!outboundIdentity) {
        return identity;
    }

    const current = sanitizeManagedIdentity(identity) ?? {};
    const hasSystemAssigned = (current.type ?? "").includes("SystemAssigned");
    const userAssignedIdentities = new Map<string, string>();
    for (const resourceId of Object.keys(current.userAssignedIdentities ?? {})) {
        userAssignedIdentities.set(resourceId.replace(/\/+$/, "").toLowerCase(), resourceId.replace(/\/+$/, ""));
    }

    if (outboundIdentity.type === "SystemAssigned") {
        if (hasSystemAssigned) {
            return current;
        }
        if (!allowAttachment) {
            throw new Error(
                "The outbound system-assigned identity must also be included in the Schema Registry managed identity.",
            );
        }
        return buildManagedIdentity(true, [...userAssignedIdentities.values()]);
    }

    const resourceId = outboundIdentity.userAssignedIdentity;
    if (!resourceId) {
        throw new Error("The outbound user-assigned identity resource ID is required.");
    }
    validateUserAssignedIdentityResourceId(resourceId);
    const normalized = resourceId.replace(/\/+$/, "").toLowerCase();
    if (userAssignedIdentities.has(normalized)) {
        return current;
    }
    if (!allowAttachment) {
        throw new Error(
            "The outbound user-assigned identity must also be included in the Schema Registry managed identity.",
        );
    }
    userAssignedIdentities.set(normalized, resourceId.replace(/\/+$/, ""));
    return buildManagedIdentity(hasSystemAssigned, [...userAssignedIdentities.values()]);
}

export function sanitizeManagedIdentity(identity?: IManagedIdentity): IManagedIdentity | undefined {
    if (!identity) {
        return identity;
    }
    return {
        type: identity.type,
        ...(identity.userAssignedIdentities ? {
            userAssignedIdentities: Object.fromEntries(
                Object.keys(identity.userAssignedIdentities).map((resourceId) => [resourceId, {}]),
            ),
        } : {}),
    };
}

export function validateUserAssignedIdentityResourceId(resourceId: string): void {
    if (!/^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.ManagedIdentity\/userAssignedIdentities\/[^/]+\/?$/i
        .test(resourceId.trim())) {
        throw new Error(`'${resourceId}' is not a user-assigned managed identity resource ID.`);
    }
}

// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as assert from "assert";
import { TokenCredential } from "@azure/core-auth";
import axios from "axios";
import * as vscode from "vscode";
import {
    buildManagedIdentity,
    DeviceRegistryClient,
    reconcileSchemaRegistryIdentity,
    validateSchemaVersionName,
} from "../src/semanticModels/deviceRegistryClient";
import {
    cleanEnrollmentForUpdate,
    DpsEnrollmentClient,
    redactEnrollment,
} from "../src/semanticModels/dpsEnrollmentClient";
import {
    hubDescriptionForWrite,
    HubRoutingClient,
} from "../src/semanticModels/hubRoutingClient";
import { SemanticModelError, SemanticRestClient } from "../src/semanticModels/restClient";
import * as hubRouting from "../src/messageEndpoint/hubRouting";
import { resetMessagePayloadFormat } from "../src/messageEndpoint/messagePayloadFormatCommands";

suite("Semantic Model Tests", () => {
    const credential: TokenCredential = {
        getToken: async () => ({
            token: "test-token",
            expiresOnTimestamp: Date.now() + 60000,
        }),
    };

    test("validates Schema Version names without removing leading zeroes", () => {
        assert.strictEqual(validateSchemaVersionName("1"), undefined);
        assert.strictEqual(validateSchemaVersionName("0001"), undefined);
        assert.strictEqual(validateSchemaVersionName("1234567890"), undefined);
        assert.ok(validateSchemaVersionName(""));
        assert.ok(validateSchemaVersionName("1a"));
        assert.ok(validateSchemaVersionName("12345678901"));
    });

    test("reconciles Schema Registry outbound identities safely", () => {
        const uami = "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id";
        assert.deepStrictEqual(
            reconcileSchemaRegistryIdentity(undefined, { type: "SystemAssigned" }, true),
            { type: "SystemAssigned" },
        );
        assert.deepStrictEqual(
            reconcileSchemaRegistryIdentity(undefined, {
                type: "UserAssigned",
                userAssignedIdentity: uami,
            }, true),
            {
                type: "UserAssigned",
                userAssignedIdentities: { [uami]: {} },
            },
        );
        assert.throws(
            () => reconcileSchemaRegistryIdentity(
                buildManagedIdentity(false, []),
                { type: "SystemAssigned" },
                false,
            ),
            /must also be included/,
        );
    });

    test("loads Registry Devices one ARM page at a time", async () => {
        const originalRequest = axios.request;
        const requests: string[] = [];
        let nextLink = "";

        try {
            (axios as any).request = async (config: any) => {
                requests.push(String(config.url));

                if (requests.length === 1) {
                    nextLink = `${new URL(config.url).origin}/next-page`;
                    return response(200, {
                        value: [{ id: "device-1", name: "device-1" }],
                        nextLink,
                    });
                }

                return response(200, {
                    value: [{ id: "device-2", name: "device-2" }],
                });
            };

            const client = new DeviceRegistryClient("sub", credential);
            const namespaceId =
                "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.DeviceRegistry/namespaces/ns";

            const first = await client.listRegistryDevicesPage(namespaceId);

            assert.strictEqual(requests.length, 1);
            assert.strictEqual(first.value[0].name, "device-1");
            assert.strictEqual(first.nextLink, nextLink);

            const second = await client.listRegistryDevicesPage(namespaceId, first.nextLink);

            assert.strictEqual(requests.length, 2);
            assert.strictEqual(second.value[0].name, "device-2");
            assert.strictEqual(second.nextLink, undefined);
        } finally {
            (axios as any).request = originalRequest;
        }
    });

    test("preserves semantic and unknown Hub fields while removing read-only projections", () => {
        const hub = {
            id: "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Devices/IotHubs/hub",
            name: "hub",
            etag: "etag",
            location: "westus",
            sku: { name: "S1", capacity: 1, tier: "Standard" },
            identity: {
                type: "SystemAssigned, UserAssigned",
                principalId: "principal",
                userAssignedIdentities: {
                    "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id": {
                        clientId: "client",
                        principalId: "principal",
                    },
                },
            },
            properties: {
                hostName: "hub.azure-devices.net",
                futureWritableSetting: { enabled: true },
                rootCertificate: {
                    enableRootCertificateV2: true,
                    lastUpdatedTimeUtc: "2026-01-01T00:00:00Z",
                },
                eventHubEndpoints: {
                    events: {
                        endpoint: "sb://service-owned",
                        path: "hub",
                        partitionIds: ["0"],
                        partitionCount: 4,
                    },
                },
                routing: {
                    routes: [{
                        name: "route",
                        source: "DeviceMessages",
                        endpointNames: ["storage"],
                        condition: "true",
                        isEnabled: true,
                        dataSchema: "/schemas/message/schemaVersions/2",
                    }],
                    endpoints: {
                        storageContainers: [{
                            name: "storage",
                            messagePayloadFormat: "DOObservationV1",
                        }],
                        eventStreams: [{
                            name: "fabric",
                            id: "read-only-event-stream-id",
                            endpointUri: "sb://example.servicebus.windows.net",
                            entityPath: "stream",
                        }],
                        cosmosDBSqlContainers: [{
                            name: "cosmos",
                            id: "read-only-cosmos-id",
                            databaseName: "db",
                            containerName: "container",
                        }],
                    },
                },
            },
        } as any;

        const body = hubDescriptionForWrite(hub) as any;

        assert.deepStrictEqual(body.properties.futureWritableSetting, { enabled: true });
        assert.strictEqual(body.properties.routing.routes[0].dataSchema, "/schemas/message/schemaVersions/2");
        assert.strictEqual(
            body.properties.routing.endpoints.storageContainers[0].messagePayloadFormat,
            "DOObservationV1",
        );
        assert.strictEqual(body.properties.routing.endpoints.eventStreams[0].id, undefined);
        assert.strictEqual(
            body.properties.routing.endpoints.eventStreams[0].endpointUri,
            "sb://example.servicebus.windows.net",
        );
        assert.strictEqual(body.properties.routing.endpoints.cosmosDBSqlContainers[0].id, undefined);
        assert.strictEqual(
            body.properties.routing.endpoints.cosmosDBSqlContainers[0].databaseName,
            "db",
        );
        assert.strictEqual(body.properties.rootCertificate.lastUpdatedTimeUtc, undefined);
        assert.strictEqual(body.properties.rootCertificate.enableRootCertificateV2, true);
        assert.strictEqual(body.properties.hostName, undefined);
        assert.strictEqual(body.properties.eventHubEndpoints.events.endpoint, undefined);
        assert.strictEqual(body.properties.eventHubEndpoints.events.partitionCount, 4);
        assert.strictEqual(body.sku.tier, undefined);
        assert.deepStrictEqual(
            body.identity.userAssignedIdentities[
                "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id"
            ],
            {},
        );
    });

    test("preserves symmetric DPS keys only for the conditional update request", async () => {
        const originalRequest = axios.request;
        const requests: any[] = [];
        try {
            (axios as any).request = async (config: any) => {
                requests.push(config);
                if (requests.length === 1) {
                    return response(200, {
                        registrationId: "device",
                        etag: "\"etag\"",
                        createdDateTimeUtc: "now",
                        lastUpdatedDateTimeUtc: "now",
                        registrationState: { assignedHub: "hub" },
                        attestation: { type: "symmetricKey" },
                        initialTwin: {
                            tags: { site: "a", $metadata: {} },
                            properties: {
                                desired: { interval: 5, $metadata: {}, $version: 3 },
                            },
                        },
                    });
                }
                if (requests.length === 2) {
                    return response(200, {
                        type: "symmetricKey",
                        symmetricKey: {
                            primaryKey: "primary-secret",
                            secondaryKey: "secondary-secret",
                        },
                    });
                }
                return response(200, config.data);
            };

            const client = new DpsEnrollmentClient("example.azure-devices-provisioning.net", credential);
            await client.updateDeviceTypeRefs("enrollments", "device", ["/thing-model"]);

            assert.strictEqual(requests.length, 3);
            assert.strictEqual(requests[1].method, "POST");
            assert.strictEqual(requests[1].data, undefined);
            assert.strictEqual(requests[2].headers["If-Match"], "\"etag\"");
            assert.deepStrictEqual(requests[2].data.deviceTypeRefs, ["/thing-model"]);
            assert.strictEqual(requests[2].data.createdDateTimeUtc, undefined);
            assert.strictEqual(requests[2].data.registrationState, undefined);
            assert.strictEqual(requests[2].data.initialTwin.tags.$metadata, undefined);
            assert.strictEqual(requests[2].data.initialTwin.properties.desired.$version, undefined);
            assert.strictEqual(
                requests[2].data.attestation.symmetricKey.primaryKey,
                "primary-secret",
            );
        } finally {
            (axios as any).request = originalRequest;
        }
    });

    test("redacts DPS keys and rejects repeated continuation tokens", async () => {
        assert.deepStrictEqual(
            redactEnrollment({
                registrationId: "device",
                attestation: {
                    type: "symmetricKey",
                    symmetricKey: { primaryKey: "secret" },
                },
            }),
            {
                registrationId: "device",
                attestation: { type: "symmetricKey" },
            },
        );
        const cleaned = cleanEnrollmentForUpdate({ etag: "etag" });
        assert.strictEqual(cleaned.etag, undefined);
        assert.strictEqual(cleaned.optionalDeviceInformation, undefined);

        const originalRequest = axios.request;
        try {
            (axios as any).request = async () => response(200, [], {
                "x-ms-continuation": "same-token",
            });
            const client = new DpsEnrollmentClient("example.azure-devices-provisioning.net", credential);
            await assert.rejects(
                client.list("enrollments", "same-token"),
                /repeated continuation token/,
            );
        } finally {
            (axios as any).request = originalRequest;
        }
    });

    test("pins credentials to the approved origin and surfaces Hub ETag conflicts", async () => {
        const rest = new SemanticRestClient(
            "https://management.azure.com",
            credential,
            "https://management.azure.com/.default",
        );
        await assert.rejects(
            rest.request("GET", "https://example.com/resource"),
            /Refusing to send credentials/,
        );

        const originalRequest = axios.request;
        let calls = 0;
        try {
            (axios as any).request = async () => {
                calls++;
                return response(412, {
                    error: {
                        code: "PreconditionFailed",
                        message: "The ETag changed.",
                    },
                });
            };
            const client = new HubRoutingClient(credential);
            await assert.rejects(
                client.updateHub({
                    id: "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Devices/IotHubs/hub",
                    name: "hub",
                    etag: "\"etag\"",
                    location: "westus",
                    properties: {},
                } as any),
                (error: SemanticModelError) =>
                    error.statusCode === 412 && error.code === "PreconditionFailed",
            );
            assert.strictEqual(calls, 1);
        } finally {
            (axios as any).request = originalRequest;
        }
    });

    test("waits for ARM deletion until the resource is absent", async () => {
        const originalRequest = axios.request;
        const requests: any[] = [];
        try {
            (axios as any).request = async (config: any) => {
                requests.push(config);
                if (requests.length === 1) {
                    return response(202, {}, { "retry-after": "0" });
                }
                if (requests.length === 2) {
                    return response(200, { name: "still-deleting" }, { "retry-after": "0" });
                }
                return response(404, {});
            };

            const rest = new SemanticRestClient(
                "https://management.azure.com",
                credential,
                "https://management.azure.com/.default",
            );
            await rest.requestArmOperation(
                "DELETE",
                "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.DeviceRegistry/schemaRegistries/registry",
                { apiVersion: "2026-11-02-preview" },
            );

            assert.strictEqual(requests.length, 3);
            assert.strictEqual(requests[1].method, "GET");
            assert.strictEqual(requests[2].method, "GET");
        } finally {
            (axios as any).request = originalRequest;
        }
    });

    test("resets endpoint message format using the service sentinel", async () => {
        const routing = {
            endpoints: {
                storageContainers: [{
                    name: "storage",
                    messagePayloadFormat: "DOObservationV1",
                }],
            },
        } as any;
        const originalGetSelectedHub = hubRouting.getSelectedHub;
        const originalUpdateHubRouting = hubRouting.updateHubRouting;
        const originalShowInformationMessage = vscode.window.showInformationMessage;
        try {
            (hubRouting as any).getSelectedHub = async () => ({ hubName: "hub" });
            (hubRouting as any).updateHubRouting = async (
                _selected: unknown,
                _title: string,
                mutate: (value: any) => void,
            ) => mutate(routing);
            (vscode.window as any).showInformationMessage = async () => undefined;

            await resetMessagePayloadFormat({ appendLine: () => undefined } as any, {
                name: "storage",
                endpointCollection: "storageContainers",
                messagePayloadFormat: "DOObservationV1",
            });

            assert.strictEqual(
                routing.endpoints.storageContainers[0].messagePayloadFormat,
                "None",
            );
        } finally {
            (hubRouting as any).getSelectedHub = originalGetSelectedHub;
            (hubRouting as any).updateHubRouting = originalUpdateHubRouting;
            (vscode.window as any).showInformationMessage = originalShowInformationMessage;
        }
    });
});

function response(status: number, data: unknown, headers: Record<string, string> = {}): any {
    return {
        status,
        statusText: "",
        data,
        headers,
    };
}

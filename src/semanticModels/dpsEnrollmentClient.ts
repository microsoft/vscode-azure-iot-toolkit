// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import { TokenCredential } from "@azure/core-auth";
import { DPS_SCOPE, DPS_SERVICE_API_VERSION } from "./constants";
import { DpsEnrollmentKind, IDpsEnrollmentRecord } from "./models";
import { SemanticRestClient } from "./restClient";

export interface IDpsEnrollmentPage {
    items: IDpsEnrollmentRecord[];
    continuation?: string;
}
export class DpsEnrollmentClient {
    private readonly rest: SemanticRestClient;

    constructor(
        serviceOperationsHostName: string,
        credential: TokenCredential,
    ) {
        if (!/^[a-z0-9.-]+(?::[0-9]+)?$/i.test(serviceOperationsHostName)) {
            throw new Error(`Invalid DPS service operations host '${serviceOperationsHostName}'.`);
        }
        this.rest = new SemanticRestClient(`https://${serviceOperationsHostName}`, credential, DPS_SCOPE);
    }

    public async list(
        kind: DpsEnrollmentKind,
        continuation?: string,
        pageSize = 50,
    ): Promise<IDpsEnrollmentPage> {
        const response = await this.rest.request<IDpsEnrollmentRecord[]>("POST", `/${kind}/query`, {
            apiVersion: DPS_SERVICE_API_VERSION,
            body: { query: "SELECT *" },
            headers: {
                "Cache-Control": "no-cache, must-revalidate",
                "x-ms-max-item-count": String(pageSize),
                ...(continuation ? { "x-ms-continuation": continuation } : {}),
            },
        });
        if (!Array.isArray(response.body)) {
            throw new Error("DPS query returned an invalid response.");
        }
        const nextContinuation = response.headers["x-ms-continuation"];
        if (continuation && nextContinuation === continuation) {
            throw new Error("DPS returned a repeated continuation token.");
        }
        return {
            items: response.body,
            continuation: nextContinuation,
        };
    }

    public async get(kind: DpsEnrollmentKind, id: string): Promise<IDpsEnrollmentRecord> {
        return (await this.rest.request<IDpsEnrollmentRecord>("GET", `/${kind}/${encodeURIComponent(id)}`, {
            apiVersion: DPS_SERVICE_API_VERSION,
        })).body;
    }

    public async updateDeviceTypeRefs(
        kind: DpsEnrollmentKind,
        id: string,
        refs: string[],
    ): Promise<IDpsEnrollmentRecord> {
        const current = await this.get(kind, id);
        const body = cleanEnrollmentForUpdate(current);
        if (current.attestation?.type?.toLowerCase() === "symmetrickey") {
            body.attestation = (await this.rest.request<IDpsEnrollmentRecord["attestation"]>(
                "POST",
                `/${kind}/${encodeURIComponent(id)}/attestationmechanism`,
                { apiVersion: DPS_SERVICE_API_VERSION },
            )).body;
        }
        body.deviceTypeRefs = refs;
        if (!current.etag) {
            throw new Error(`DPS ${kind === "enrollments" ? "enrollment" : "enrollment group"} '${id}' did not return an ETag.`);
        }

        return (await this.rest.request<IDpsEnrollmentRecord>("PUT", `/${kind}/${encodeURIComponent(id)}`, {
            apiVersion: DPS_SERVICE_API_VERSION,
            body,
            headers: {
                "If-Match": current.etag,
            },
        })).body;
    }
}

export function redactEnrollment(record: IDpsEnrollmentRecord): IDpsEnrollmentRecord {
    const result = clone(record);
    if (result.attestation) {
        delete result.attestation.symmetricKey;
    }
    return result;
}

export function cleanEnrollmentForUpdate(record: IDpsEnrollmentRecord): IDpsEnrollmentRecord {
    const result = clone(record);
    for (const key of ["createdDateTimeUtc", "lastUpdatedDateTimeUtc", "registrationState", "etag"]) {
        delete result[key];
    }

    const initialTwin = result.initialTwin as {
        tags?: Record<string, unknown>;
        properties?: {
            desired?: Record<string, unknown>;
        };
    } | undefined;
    if (initialTwin) {
        initialTwin.tags = cleanTwinCollection(initialTwin.tags);
        initialTwin.properties = initialTwin.properties ?? {};
        initialTwin.properties.desired = cleanTwinCollection(initialTwin.properties.desired);
    }
    if (result.optionalDeviceInformation !== undefined) {
        result.optionalDeviceInformation = cleanTwinCollection(
            result.optionalDeviceInformation as Record<string, unknown>,
        );
    }
    return removeUndefined(result) as IDpsEnrollmentRecord;
}

function cleanTwinCollection(collection?: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(collection ?? {})) {
        if (key !== "$metadata" && key !== "$version") {
            result[key] = value;
        }
    }
    return result;
}

function removeUndefined(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(removeUndefined);
    }
    if (value && typeof value === "object") {
        const result: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) {
            if (item !== undefined) {
                result[key] = removeUndefined(item);
            }
        }
        return result;
    }
    return value;
}

function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value));
}

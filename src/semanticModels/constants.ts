// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

export const ADR_API_VERSION = "2026-11-02-preview";
export const DPS_SERVICE_API_VERSION = "2026-11-02-preview";
export const IOTHUB_API_VERSION = "2026-10-01-preview";

export const ARM_SCOPE = "https://management.azure.com/.default";
export const DPS_SCOPE = "https://azure-devices-provisioning.net/.default";

export const PUBLIC_ARM_ENDPOINT = "https://management.azure.com";
export const ADR_CANARY_ARM_ENDPOINT = "https://centraluseuap.management.azure.com";

const ALLOWED_ADR_ARM_ENDPOINTS = new Set([
    PUBLIC_ARM_ENDPOINT,
    ADR_CANARY_ARM_ENDPOINT,
]);

export function getAdrArmEndpoint(): string {
    let configured = process.env.AZURE_IOT_ADR_ARM_ENDPOINT;
    if (!configured) {
        try {
            const vscode = require("vscode") as typeof import("vscode");
            configured = vscode.workspace
                .getConfiguration("azure-iot-toolkit")
                .get<string>("semanticModels.adrArmEndpoint");
        } catch {
            configured = undefined;
        }
    }
    configured = configured || PUBLIC_ARM_ENDPOINT;
    const endpoint = configured.replace(/\/+$/, "");
    if (!ALLOWED_ADR_ARM_ENDPOINTS.has(endpoint)) {
        throw new Error(`Unsupported Device Registry ARM endpoint '${configured}'.`);
    }
    return endpoint;
}

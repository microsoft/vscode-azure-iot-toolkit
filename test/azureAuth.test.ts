// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as assert from "assert";
// VS Code hands out different objects for "https" and "node:https"; the Azure SDK uses the latter.
import https from "node:https";
import { resolve } from "path";
import { PassThrough } from "stream";
import * as vscode from "vscode";
import { AzExtTreeItem, IActionContext } from "@microsoft/vscode-azext-utils";
import { Constants } from "../src/constants";
import { IoTHubResourceExplorer } from "../src/iotHubResourceExplorer";
import { EndpointsLabelNode } from "../src/Nodes/Endpoints/EndpointsLabelNode";
import { IoTHubAccountTreeItem } from "../src/Nodes/IoTHub/IoTHubAccountTreeItem";

const HOME = "11111111-1111-1111-1111-111111111111";
const GUEST = "22222222-2222-2222-2222-222222222222";
const LOCKED = "33333333-3333-3333-3333-333333333333";
const BROKEN = "44444444-4444-4444-4444-444444444444";

const hubId = "/subscriptions/sub-guest/resourceGroups/rg/providers/Microsoft.Devices/IotHubs/guest-hub";
const guestHub = {
    id: hubId,
    name: "guest-hub",
    location: "japaneast",
    properties: {
        hostName: "guest-hub.azure-devices.net",
        eventHubEndpoints: { events: { endpoint: "sb://guest/", path: "guest-hub" } },
        routing: { endpoints: { eventHubs: [], serviceBusQueues: [], serviceBusTopics: [], storageContainers: [] } },
    },
};
const subscription = (id: string, tenantId: string) => ({ subscriptionId: id, displayName: id, tenantId });

// Like ARM, answers only for the tenant that issued the token.
function armResponse(tenant: string, path: string): [number, unknown] {
    if (path === "/tenants") {
        return [200, { value: [HOME, GUEST, LOCKED, BROKEN].map((tenantId) => ({ tenantId, displayName: `name-${tenantId[0]}` })) }];
    }
    if (path === "/subscriptions") {
        switch (tenant) {
            case HOME: return [200, { value: [subscription("sub-home", HOME)] }];
            // sub-home is also visible here, as with a delegated subscription
            case GUEST: return [200, { value: [subscription("sub-guest", GUEST), subscription("sub-home", HOME)] }];
            case LOCKED: return [200, { value: [subscription("sub-locked", LOCKED)] }];
            default: return [403, { error: { code: "Forbidden", message: "blocked by policy" } }];
        }
    }
    if (path.startsWith("/subscriptions/sub-guest/")) {
        if (tenant !== GUEST) {
            return [401, { error: { code: "InvalidAuthenticationTokenTenant", message: "wrong issuer" } }];
        }
        return path.endsWith("/listkeys")
            ? [200, { keyName: "iothubowner", primaryKey: "key", rights: "RegistryWrite" }]
            : [200, { value: [guestHub] }];
    }
    return [404, { error: { code: "NotFound", message: path } }];
}

suite("Azure tenants", () => {
    const originals = {
        getSession: vscode.authentication.getSession,
        request: https.request,
        showQuickPick: vscode.window.showQuickPick,
    };
    const account = { id: "user", label: "user@example.com" };
    const originalContext = Constants.ExtensionContext;
    let signedInTenants: Set<string>;

    setup(() => {
        Constants.ResourcesFolderPath = resolve(__dirname, "../../resources");
        const state = new Map<string, unknown>();
        Constants.ExtensionContext = {
            globalState: {
                get: (key: string) => state.get(key),
                update: async (key: string, value: unknown) => { state.set(key, value); },
            },
        } as unknown as vscode.ExtensionContext;
        signedInTenants = new Set([HOME, GUEST, BROKEN]);
        (vscode.authentication as any).getSession = async (_provider: string, scopes: string[], options: vscode.AuthenticationGetSessionOptions) => {
            const tenant = scopes.find((s) => s.startsWith("VSCODE_TENANT:"))?.split(":")[1] ?? HOME;
            if (options.createIfNone || options.forceNewSession) {
                signedInTenants.add(tenant);
            }
            return signedInTenants.has(tenant) ? { id: tenant, accessToken: tenant, account, scopes } : undefined;
        };
        (https as any).request = (options: https.RequestOptions, callback: (res: unknown) => void) => {
            const tenant = new Headers(options.headers as Record<string, string>).get("authorization").replace("Bearer ", "");
            const [statusCode, body] = armResponse(tenant, options.path.split("?")[0]);
            const request = Object.assign(new PassThrough(), { setTimeout: () => undefined });
            setImmediate(() => {
                const response = Object.assign(new PassThrough(), { statusCode, headers: { "content-type": "application/json" } });
                callback(response);
                response.end(JSON.stringify(body));
            });
            return request;
        };
    });

    teardown(() => {
        Constants.ExtensionContext = originalContext;
        (vscode.authentication as any).getSession = originals.getSession;
        (https as any).request = originals.request;
        (vscode.window as any).showQuickPick = originals.showQuickPick;
    });

    const outputChannel = () => vscode.window.createOutputChannel("azureAuth.test");

    // Answers each quick pick with the item whose label contains the next entry.
    function pick(...labels: string[]): string[][] {
        const shown: string[][] = [];
        (vscode.window as any).showQuickPick = async (items: Promise<vscode.QuickPickItem[]>) => {
            const resolved = await items;
            shown.push(resolved.map((i) => i.label));
            const label = labels.shift();
            return resolved.find((i) => i.label.includes(label));
        };
        return shown;
    }

    test("selects an IoT Hub in a non-default tenant and then loads its endpoints", async () => {
        const shown = pick("sub-guest", "guest-hub");
        const hub = await new IoTHubResourceExplorer(outputChannel()).selectIoTHub();

        assert.deepStrictEqual(shown[0].filter((l) => l.startsWith("sub-")).sort(), ["sub-guest", "sub-home"]);
        assert.strictEqual(hub?.name, "guest-hub");

        const endpoints = await new EndpointsLabelNode().getChildren();
        assert.strictEqual(endpoints.length, 5, JSON.stringify(endpoints));
    });

    test("offers sign-in for a tenant that needs it, then lists its subscriptions", async () => {
        const shown = pick("Sign in to name-3", "no such item");
        await new IoTHubResourceExplorer(outputChannel()).selectIoTHub();

        assert.ok(!shown[0].includes("sub-locked"));
        assert.ok(shown[1].includes("sub-locked"), JSON.stringify(shown));
    });

    test("tree lists hubs across tenants and keeps inaccessible tenants visible", async () => {
        const context = { telemetry: { properties: {} } } as unknown as IActionContext;
        const children = await new IoTHubAccountTreeItem(undefined).loadMoreChildrenImpl(true, context);

        assert.deepStrictEqual(children.map((c) => c.label).sort(),
            ["Sign in to name-3...", "Sign in to name-4...", "sub-guest", "sub-home"]);
        const guest = children.find((c) => c.label === "sub-guest") as AzExtTreeItem & { loadMoreChildrenImpl: any };
        const hubs = await guest.loadMoreChildrenImpl(true, context);
        assert.deepStrictEqual(hubs.map((h: AzExtTreeItem) => h.label), ["guest-hub"]);
        assert.match(children.find((c) => c.label === "Sign in to name-4...").description, /blocked by policy/);
    });
});

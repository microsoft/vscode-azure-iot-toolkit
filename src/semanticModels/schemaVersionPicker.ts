// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { getCredential, getSubscriptions, ensureLoggedIn } from "../azureAuth";
import { pickOne, promptRequired } from "../common/ui";
import { ARM_SCOPE } from "./constants";
import { DeviceRegistryClient } from "./deviceRegistryClient";
import { formatSchemaVersionReference } from "./resourceIds";

export type SemanticSchemaType = "ThingModel" | "MessageSchema";

export type ReferenceSelection =
    { kind: "keep" } |
    { kind: "remove" } |
    { kind: "set"; resourceId: string };

export interface IReferencePickerOptions {
    expectedSchemaType: SemanticSchemaType;
    subscriptionId: string;
    currentResourceId?: string;
    allowRemove?: boolean;
    allowKeep?: boolean;
}
interface IActionQuickPickItem extends vscode.QuickPickItem {
    action: "keep" | "select" | "manual" | "remove";
}

interface IVersionQuickPickItem extends vscode.QuickPickItem {
    action: "version" | "subscription" | "manual";
    resourceId?: string;
}

export async function pickSchemaVersionReference(
    options: IReferencePickerOptions,
): Promise<ReferenceSelection> {
    const actions: IActionQuickPickItem[] = [];
    if (options.allowKeep !== false) {
        actions.push({
            label: options.currentResourceId ? "Keep current value" : "Leave unset",
            description: options.currentResourceId ?
                formatSchemaVersionReference(options.currentResourceId) :
                "Do not assign a Schema Version",
            action: "keep",
        });
    }
    actions.push(
        {
            label: `Select a ${schemaTypeLabel(options.expectedSchemaType)} Schema Version`,
            action: "select",
        },
        {
            label: "Enter a resource ID manually",
            action: "manual",
        },
    );
    if (options.allowRemove && options.currentResourceId) {
        actions.push({
            label: "Remove the current value",
            description: formatSchemaVersionReference(options.currentResourceId),
            action: "remove",
        });
    }

    const action = await pickOne(actions, `Choose a ${schemaTypeLabel(options.expectedSchemaType)} reference`);
    if (action.action === "keep") {
        return { kind: "keep" };
    }
    if (action.action === "remove") {
        return { kind: "remove" };
    }
    if (action.action === "manual") {
        return { kind: "set", resourceId: await promptResourceId() };
    }

    return {
        kind: "set",
        resourceId: await browseSchemaVersions(options.subscriptionId, options.expectedSchemaType),
    };
}

async function browseSchemaVersions(
    initialSubscriptionId: string,
    expectedSchemaType: SemanticSchemaType,
): Promise<string> {
    if (!(await ensureLoggedIn([ARM_SCOPE], true))) {
        throw new Error("Sign in to Azure first.");
    }

    let subscriptionId = initialSubscriptionId;
    while (subscriptionId) {
        const items = await listVersionItems(subscriptionId, expectedSchemaType);
        const picked = await pickOne<IVersionQuickPickItem>([
            ...items,
            {
                label: "$(account) Choose another subscription",
                action: "subscription",
            },
            {
                label: "$(edit) Enter a resource ID manually",
                action: "manual",
            },
        ], `Select a ${schemaTypeLabel(expectedSchemaType)} Schema Version`, true);

        if (picked.action === "version") {
            return picked.resourceId;
        }
        if (picked.action === "manual") {
            return promptResourceId();
        }
        subscriptionId = await pickSubscription(subscriptionId);
    }
    throw new Error("Select an Azure subscription.");
}

async function listVersionItems(
    subscriptionId: string,
    expectedSchemaType: SemanticSchemaType,
): Promise<IVersionQuickPickItem[]> {
    const client = new DeviceRegistryClient(subscriptionId, getCredential());
    const items: IVersionQuickPickItem[] = [];
    for (const registry of await client.listSchemaRegistries()) {
        for (const schema of await client.listSchemas(registry.id)) {
            if (schema.properties?.schemaType?.toLowerCase() !== expectedSchemaType.toLowerCase()) {
                continue;
            }
            for (const version of await client.listSchemaVersions(schema.id)) {
                items.push({
                    label: `${schema.name}/${version.name}`,
                    description: `${registry.name} • ${schema.properties?.format ?? ""}`,
                    detail: `${version.properties?.provisioningState ?? "Unknown"} • ${subscriptionId}`,
                    action: "version",
                    resourceId: version.id,
                });
            }
        }
    }
    return items;
}

async function pickSubscription(currentSubscriptionId: string): Promise<string> {
    const subscriptions = await getSubscriptions(getCredential());
    const picked = await pickOne(
        subscriptions.map((subscription) => ({
            label: subscription.displayName,
            description: subscription.subscriptionId === currentSubscriptionId ? "current" : subscription.subscriptionId,
            subscriptionId: subscription.subscriptionId,
        })),
        "Select an Azure subscription",
        true,
    );
    return picked.subscriptionId;
}

function promptResourceId(): Promise<string> {
    return promptRequired({
        prompt: "Schema Version resource ID",
        placeHolder: "/subscriptions/.../providers/Microsoft.DeviceRegistry/schemaRegistries/.../schemas/.../schemaVersions/1",
    });
}

function schemaTypeLabel(schemaType: SemanticSchemaType): string {
    return schemaType === "ThingModel" ? "Thing Model" : "Message Schema";
}

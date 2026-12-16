// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import { ResourceGroup, ResourceManagementClient } from "@azure/arm-resources";
import { TokenCredential } from "@azure/core-auth";
import * as vscode from "vscode";
import { ensureLoggedIn } from "../azureAuth";
import {
    confirmDestructiveAction,
    openReadOnlyJson,
    pickOne,
    promptRequired,
    requireInput,
    withProgress,
} from "../common/ui";
import { ARM_SCOPE } from "./constants";
import {
    buildManagedIdentity,
    DeviceRegistryClient,
    reconcileSchemaRegistryIdentity,
    sanitizeManagedIdentity,
    validateSchemaVersionName,
    validateUserAssignedIdentityResourceId,
} from "./deviceRegistryClient";
import {
    IManagedIdentity,
    IOutboundIdentity,
    IArmResource,
} from "./models";
import { SemanticModelError } from "./restClient";
import { pickSchemaVersionReference } from "./schemaVersionPicker";
import {
    RegistryDeviceTreeItem,
    RegistryDevicesTreeItem,
    SchemaRegistriesTreeItem,
    SchemaRegistryTreeItem,
    SchemasTreeItem,
    SchemaTreeItem,
    SchemaVersionTreeItem,
} from "./treeItems";

export class SemanticModelCommands {
    constructor(private readonly outputChannel: vscode.OutputChannel) {
    }
    public async createSchemaRegistry(node: SchemaRegistriesTreeItem): Promise<void> {
        await requireArmSignIn();
        const resourceGroup = await pickResourceGroup(node);
        const name = await promptRequired({ prompt: "Schema Registry name" });
        const registryNamespace = await promptRequired({
            prompt: "Schema Registry namespace",
            value: name,
        });
        const storageAccountContainerUrl = await promptRequired({
            prompt: "ADLS Gen2 container URL",
            placeHolder: "https://<account>.blob.core.windows.net/<container>",
            validateInput: validateHttpsUrl,
        });
        const displayName = await promptOptionalText("Display name");
        const description = await promptOptionalText("Description");
        const tags = await promptTags();
        const outbound = await promptOutboundIdentity(undefined, false);
        const managed = await promptManagedIdentity(undefined, false);
        const identity = reconcileSchemaRegistryIdentity(
            managed.identity,
            outbound.value ?? undefined,
            !managed.explicit,
        );

        const created = await withProgress(`Creating Schema Registry '${name}'...`, () =>
            getClient(node).createSchemaRegistry({
                resourceGroupName: resourceGroup.name,
                name,
                location: resourceGroup.location,
                namespace: registryNamespace,
                storageAccountContainerUrl,
                displayName,
                description,
                tags,
                outboundIdentity: outbound.value ?? undefined,
                identity,
            }));
        this.log(`Created Schema Registry '${created.name}'.`);
    }

    public viewSchemaRegistry(node: SchemaRegistryTreeItem): Promise<void> {
        return showProperties(node.registry);
    }

    public async updateSchemaRegistry(node: SchemaRegistryTreeItem): Promise<void> {
        await requireArmSignIn();
        const current = await getClient(node).getSchemaRegistry(node.registry.id);
        const displayName = await promptText("Display name. Leave blank to clear", current.properties?.displayName ?? "");
        const description = await promptText("Description. Leave blank to clear", current.properties?.description ?? "");
        const tags = await promptTags(current.tags, true);
        const outbound = await promptOutboundIdentity(current.properties?.outboundIdentity, true);
        const managed = await promptManagedIdentity(current.identity, true);
        const finalOutbound = outbound.changed ?
            outbound.value ?? undefined :
            current.properties?.outboundIdentity;
        const currentIdentity = sanitizeManagedIdentity(current.identity);
        const finalIdentity = reconcileSchemaRegistryIdentity(
            managed.identity ?? currentIdentity,
            finalOutbound,
            !managed.explicit,
        );

        const properties: Record<string, unknown> = {
            displayName,
            description,
        };
        if (outbound.changed) {
            properties.outboundIdentity = outbound.value;
        }
        const patch: Record<string, unknown> = { properties };
        if (tags.changed) {
            patch.tags = tags.value;
        }
        if (managed.explicit || JSON.stringify(finalIdentity) !== JSON.stringify(currentIdentity)) {
            patch.identity = finalIdentity;
        }

        await withProgress(`Updating Schema Registry '${current.name}'...`, () =>
            getClient(node).updateSchemaRegistry(current.id, patch));
        this.log(`Updated Schema Registry '${current.name}'.`);
    }

    public async deleteSchemaRegistry(node: SchemaRegistryTreeItem): Promise<void> {
        await confirmDestructiveAction(
            `Delete Schema Registry '${node.registry.name}'?`,
            "Delete",
            "Schemas and Schema Versions in this registry will no longer be available.",
        );
        await withProgress(`Deleting Schema Registry '${node.registry.name}'...`, () =>
            getClient(node).deleteSchemaRegistry(node.registry.id));
        this.log(`Deleted Schema Registry '${node.registry.name}'.`);
    }

    public async createSchema(node: SchemasTreeItem): Promise<void> {
        await requireArmSignIn();
        const name = await promptRequired({ prompt: "Schema name" });
        const schemaType = (await pickOne(
            ["ThingModel", "MessageSchema", "ThingDescription"].map((label) => ({ label })),
            "Select the schema type",
        )).label;
        const schemaFormat = await promptRequired({
            prompt: "Schema format",
            value: schemaType === "MessageSchema" ? "JsonSchema/draft-07" : "JsonLD/1.1",
        });
        const displayName = await promptOptionalText("Display name");
        const description = await promptOptionalText("Description");
        const tags = await promptTags();

        const created = await withProgress(`Creating Schema '${name}'...`, () =>
            getClient(node).createSchema(node.registry.id, {
                name,
                schemaType,
                format: schemaFormat,
                displayName,
                description,
                tags,
            }));
        this.log(`Created Schema '${created.name}'.`);
    }

    public viewSchema(node: SchemaTreeItem): Promise<void> {
        return showProperties(node.schema);
    }

    public async deleteSchema(node: SchemaTreeItem): Promise<void> {
        await confirmDestructiveAction(
            `Delete Schema '${node.schema.name}'?`,
            "Delete",
            "All Schema Versions under this Schema must be deleted first.",
        );
        await withProgress(`Deleting Schema '${node.schema.name}'...`, () =>
            getClient(node).deleteSchema(node.schema.id));
        this.log(`Deleted Schema '${node.schema.name}'.`);
    }

    public async createSchemaVersion(node: SchemaTreeItem): Promise<void> {
        await requireArmSignIn();
        const version = await promptRequired({
            prompt: "Schema Version name",
            placeHolder: "1",
            validateInput: validateSchemaVersionName,
        });
        const files = await vscode.window.showOpenDialog({
            canSelectFiles: true,
            canSelectFolders: false,
            canSelectMany: false,
            openLabel: "Use as Schema Content",
        });
        const file = requireInput(files?.[0]);
        const schemaContent = Buffer.from(await vscode.workspace.fs.readFile(file)).toString("utf8");
        const description = await promptOptionalText("Description");

        let retry = true;
        while (retry) {
            try {
                const created = await withProgress(`Creating Schema Version '${version}'...`, () =>
                    getClient(node).createSchemaVersion(node.schema.id, version, schemaContent, description));
                this.log(`Created Schema Version '${created.name}' for Schema '${node.schema.name}'.`);
                return;
            } catch (error) {
                if (!(error instanceof SemanticModelError) || error.code !== "StorageRbacPermissionMissing") {
                    throw error;
                }
                const choice = await vscode.window.showWarningMessage(
                    "The Schema Registry identity does not yet have access to the storage container.",
                    { modal: true, detail: error.message },
                    "Retry",
                );
                retry = choice === "Retry";
                if (!retry) {
                    throw error;
                }
            }
        }
    }

    public async viewSchemaVersion(node: SchemaVersionTreeItem): Promise<void> {
        const current = await getClient(node).getSchemaVersion(node.version.id);
        return showProperties(current);
    }

    public async openSchemaVersionContent(node: SchemaVersionTreeItem): Promise<void> {
        const current = await getClient(node).getSchemaVersion(node.version.id);
        const document = await vscode.workspace.openTextDocument({
            content: current.properties?.schemaContent ?? "",
            language: "plaintext",
        });
        await vscode.window.showTextDocument(document, { preview: true });
    }

    public async saveSchemaVersionContent(node: SchemaVersionTreeItem): Promise<void> {
        const current = await getClient(node).getSchemaVersion(node.version.id);
        const uri = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(`${node.version.name}.json`),
            saveLabel: "Save Schema Content",
        });
        if (!uri) {
            return;
        }
        await vscode.workspace.fs.writeFile(
            uri,
            Buffer.from(current.properties?.schemaContent ?? "", "utf8"),
        );
    }

    public async copySchemaVersionResourceId(node: SchemaVersionTreeItem): Promise<void> {
        await vscode.env.clipboard.writeText(node.version.id);
        vscode.window.showInformationMessage("Schema Version resource ID copied.");
    }

    public async deleteSchemaVersion(node: SchemaVersionTreeItem): Promise<void> {
        await confirmDestructiveAction(
            `Delete Schema Version '${node.version.name}'?`,
            "Delete",
            "References to this Schema Version will become invalid.",
        );
        await withProgress(`Deleting Schema Version '${node.version.name}'...`, () =>
            getClient(node).deleteSchemaVersion(node.version.id));
        this.log(`Deleted Schema Version '${node.version.name}'.`);
    }

    public async createRegistryDevice(node: RegistryDevicesTreeItem): Promise<void> {
        await requireArmSignIn();
        const name = await promptRequired({ prompt: "Registry Device name" });
        const location = node.namespace.location ?? await promptRequired({ prompt: "Azure location" });
        const enablementState = (await pickOne(
            [{ label: "Enabled" }, { label: "Disabled" }],
            "Select the enablement state",
        )).label as "Enabled" | "Disabled";
        const externalDeviceId = await promptOptionalText("External device ID");
        const manufacturer = await promptOptionalText("Manufacturer");
        const model = await promptOptionalText("Model");
        const hardwareRevision = await promptOptionalText("Hardware revision");
        const softwareRevision = await promptOptionalText("Software revision");
        const tags = await promptTags();
        const reference = await pickSchemaVersionReference({
            expectedSchemaType: "ThingModel",
            subscriptionId: node.subscription.subscriptionId,
        });

        const created = await withProgress(`Creating Registry Device '${name}'...`, () =>
            getClient(node).createRegistryDevice(node.namespace.id, {
                name,
                location,
                enablementState,
                externalDeviceId,
                manufacturer,
                model,
                hardwareRevision,
                softwareRevision,
                tags,
                deviceTypeRef: reference.kind === "set" ? reference.resourceId : undefined,
            }));
        this.log(`Created Registry Device '${created.name}'.`);
    }

    public viewRegistryDevice(node: RegistryDeviceTreeItem): Promise<void> {
        return showProperties(node.device);
    }

    public async assignRegistryDeviceThingModel(node: RegistryDeviceTreeItem): Promise<void> {
        await requireArmSignIn();
        const reference = await pickSchemaVersionReference({
            expectedSchemaType: "ThingModel",
            subscriptionId: node.subscription.subscriptionId,
            currentResourceId: node.device.properties?.deviceTypeRefs?.[0],
            allowKeep: false,
        });
        if (reference.kind !== "set") {
            return;
        }
        await withProgress(`Assigning Thing Model to '${node.device.name}'...`, () =>
            getClient(node).updateRegistryDeviceTypeRefs(node.device.id, [reference.resourceId]));
        this.log(`Assigned a Thing Model to Registry Device '${node.device.name}'.`);
    }

    public async removeRegistryDeviceThingModel(node: RegistryDeviceTreeItem): Promise<void> {
        await confirmDestructiveAction(
            `Remove the Thing Model from Registry Device '${node.device.name}'?`,
            "Remove",
        );
        await withProgress(`Removing Thing Model from '${node.device.name}'...`, () =>
            getClient(node).updateRegistryDeviceTypeRefs(node.device.id, []));
        this.log(`Removed the Thing Model from Registry Device '${node.device.name}'.`);
    }

    public async copyRegistryDeviceThingModel(node: RegistryDeviceTreeItem): Promise<void> {
        const resourceId = node.device.properties?.deviceTypeRefs?.[0];
        if (!resourceId) {
            throw new Error(`Registry Device '${node.device.name}' does not have a Thing Model reference.`);
        }
        await vscode.env.clipboard.writeText(resourceId);
        vscode.window.showInformationMessage("Thing Model resource ID copied.");
    }

    private log(message: string): void {
        this.outputChannel.appendLine(`[SemanticModels] ${message}`);
        vscode.window.showInformationMessage(message);
    }
}

function getClient(node: { subscription: { subscriptionId: string; credentials: unknown } }): DeviceRegistryClient {
    return new DeviceRegistryClient(
        node.subscription.subscriptionId,
        node.subscription.credentials as TokenCredential,
    );
}

async function requireArmSignIn(): Promise<void> {
    if (!(await ensureLoggedIn([ARM_SCOPE], true))) {
        throw new Error("Sign in to Azure first.");
    }
}

async function showProperties(resource: IArmResource): Promise<void> {
    await openReadOnlyJson({
        label: `${resource.name}-properties`,
        fullId: resource.id,
    }, resource);
}

async function pickResourceGroup(
    node: { subscription: { subscriptionId: string; credentials: unknown } },
): Promise<ResourceGroup> {
    const client = new ResourceManagementClient(
        node.subscription.credentials as TokenCredential,
        node.subscription.subscriptionId,
    );
    const groups: ResourceGroup[] = [];
    for await (const group of client.resourceGroups.list()) {
        groups.push(group);
    }
    if (groups.length === 0) {
        throw new Error("Create an Azure resource group before creating a Schema Registry.");
    }
    const picked = await pickOne(
        groups
            .filter((group) => !!group.name && !!group.location)
            .map((group) => ({
                label: group.name,
                description: group.location,
                group,
            })),
        "Select a resource group",
    );
    return picked.group;
}

async function promptOptionalText(prompt: string): Promise<string | undefined> {
    const value = await promptText(prompt, "");
    return value || undefined;
}

async function promptText(prompt: string, value: string): Promise<string> {
    return requireInput(await vscode.window.showInputBox({
        prompt,
        value,
        ignoreFocusOut: true,
    })).trim();
}

interface ITagsResult {
    changed: boolean;
    value?: Record<string, string>;
}

function promptTags(): Promise<Record<string, string> | undefined>;
function promptTags(current: Record<string, string> | undefined, isUpdate: true): Promise<ITagsResult>;
async function promptTags(
    current?: Record<string, string>,
    isUpdate = false,
): Promise<ITagsResult | Record<string, string> | undefined> {
    if (isUpdate) {
        const action = await pickOne([
            { label: "Keep current tags", action: "keep" },
            { label: "Replace tags", action: "replace" },
            { label: "Clear tags", action: "clear" },
        ], "Update Schema Registry tags");
        if (action.action === "keep") {
            return { changed: false };
        }
        if (action.action === "clear") {
            return { changed: true, value: {} };
        }
        return { changed: true, value: await promptTagObject(current) };
    }
    return promptTagObject();
}

async function promptTagObject(current?: Record<string, string>): Promise<Record<string, string> | undefined> {
    const text = await promptText(
        "Tags as a JSON object. Leave blank for no tags",
        current ? JSON.stringify(current) : "",
    );
    if (!text) {
        return undefined;
    }
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        throw new Error("Tags must be a valid JSON object.");
    }
    if (!value || Array.isArray(value) || typeof value !== "object" ||
        Object.values(value).some((item) => typeof item !== "string")) {
        throw new Error("Tags must be a JSON object whose values are strings.");
    }
    return value as Record<string, string>;
}

interface IOutboundIdentityResult {
    changed: boolean;
    value?: IOutboundIdentity | null;
}

async function promptOutboundIdentity(
    current: IOutboundIdentity | undefined,
    isUpdate: boolean,
): Promise<IOutboundIdentityResult> {
    const items = [
        ...(isUpdate ? [{
            label: "Keep current outbound identity",
            description: describeOutboundIdentity(current),
            action: "keep",
        }] : []),
        {
            label: "Use service default",
            description: "System-assigned identity when enabled; otherwise no outbound identity",
            action: "default",
        },
        { label: "System-assigned outbound identity", action: "system" },
        { label: "User-assigned outbound identity", action: "user" },
    ];
    const picked = await pickOne(items, "Select the Schema Registry outbound identity");
    if (picked.action === "keep") {
        return { changed: false, value: current };
    }
    if (picked.action === "default") {
        return { changed: true, value: null };
    }
    if (picked.action === "system") {
        return { changed: true, value: { type: "SystemAssigned" } };
    }
    const resourceId = await promptRequired({
        prompt: "Outbound user-assigned identity resource ID",
        validateInput: validateUserAssignedIdentityInput,
    });
    return {
        changed: true,
        value: {
            type: "UserAssigned",
            userAssignedIdentity: resourceId,
        },
    };
}

interface IManagedIdentityResult {
    explicit: boolean;
    identity?: IManagedIdentity;
}

async function promptManagedIdentity(
    current: IManagedIdentity | undefined,
    isUpdate: boolean,
): Promise<IManagedIdentityResult> {
    const picked = await pickOne([
        {
            label: isUpdate ? "Keep current managed identities" : "Automatically attach the outbound identity",
            description: isUpdate ? current?.type ?? "None" : "Recommended",
            action: "automatic",
        },
        { label: "No managed identity", action: "none" },
        { label: "System-assigned identity", action: "system" },
        { label: "User-assigned identities", action: "user" },
        { label: "System-assigned and user-assigned identities", action: "both" },
    ], "Select the Schema Registry managed identity");

    if (picked.action === "automatic") {
        return {
            explicit: false,
            identity: isUpdate ? sanitizeManagedIdentity(current) : undefined,
        };
    }
    if (picked.action === "none") {
        return { explicit: true, identity: buildManagedIdentity(false, []) };
    }

    const userIds = picked.action === "user" || picked.action === "both" ?
        await promptUserAssignedIdentityIds() :
        [];
    return {
        explicit: true,
        identity: buildManagedIdentity(
            picked.action === "system" || picked.action === "both",
            userIds,
        ),
    };
}

async function promptUserAssignedIdentityIds(): Promise<string[]> {
    const text = await promptRequired({
        prompt: "User-assigned identity resource IDs, separated by commas or new lines",
        validateInput: (value) => {
            try {
                for (const resourceId of splitResourceIds(value)) {
                    validateUserAssignedIdentityResourceId(resourceId);
                }
                return undefined;
            } catch (error) {
                return error instanceof Error ? error.message : String(error);
            }
        },
    });
    return splitResourceIds(text);
}

function splitResourceIds(value: string): string[] {
    return value.split(/[,\n]/).map((item) => item.trim()).filter(Boolean);
}

function describeOutboundIdentity(identity?: IOutboundIdentity): string {
    if (!identity) {
        return "Service default (system-assigned identity when enabled)";
    }
    return identity.type === "UserAssigned" ?
        identity.userAssignedIdentity ?? "UserAssigned" :
        identity.type;
}

function validateUserAssignedIdentityInput(value: string): string | undefined {
    try {
        validateUserAssignedIdentityResourceId(value);
        return undefined;
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}

function validateHttpsUrl(value: string): string | undefined {
    try {
        const url = new URL(value);
        return url.protocol === "https:" ? undefined : "Enter an HTTPS URL.";
    } catch {
        return "Enter a valid HTTPS URL.";
    }
}

// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import { TokenCredential } from "@azure/core-auth";
import {
    AzExtParentTreeItem,
    AzExtTreeItem,
    ISubscriptionContext,
} from "@microsoft/vscode-azext-utils";
import * as vscode from "vscode";
import {
    VSCodeAccountTreeItemBase,
    VSCodeSubscriptionTreeItemBase,
} from "../Nodes/VSCodeAccountTreeItemBase";
import { DeviceRegistryClient } from "./deviceRegistryClient";
import {
    NamespaceResource,
    RegistryDeviceResource,
    SchemaRegistryResource,
    SchemaResource,
    SchemaVersionResource,
} from "./models";
import { formatSchemaVersionReference } from "./resourceIds";

export class SemanticModelsAccountTreeItem extends VSCodeAccountTreeItemBase {
    public createSubscriptionTreeItem(root: ISubscriptionContext): VSCodeSubscriptionTreeItemBase {
        return new SemanticModelsSubscriptionTreeItem(this, root);
    }
}
export class SemanticModelsSubscriptionTreeItem extends VSCodeSubscriptionTreeItemBase {
    public readonly childTypeLabel = "Semantic Model resource";

    public hasMoreChildrenImpl(): boolean {
        return false;
    }

    public async loadMoreChildrenImpl(): Promise<AzExtTreeItem[]> {
        return [
            new SchemaRegistriesTreeItem(this),
            new NamespacesTreeItem(this),
        ];
    }
}

export class SchemaRegistriesTreeItem extends AzExtParentTreeItem {
    public readonly contextValue = "semanticSchemaRegistries";
    public readonly label = "Schema Registries";
    public readonly childTypeLabel = "Schema Registry";
    public get iconPath(): vscode.ThemeIcon {
        return new vscode.ThemeIcon("database");
    }

    public hasMoreChildrenImpl(): boolean {
        return false;
    }

    public async loadMoreChildrenImpl(): Promise<SchemaRegistryTreeItem[]> {
        const client = getClient(this);
        return (await client.listSchemaRegistries()).map((registry) =>
            new SchemaRegistryTreeItem(this, registry));
    }
}

export class SchemaRegistryTreeItem extends AzExtParentTreeItem {
    public readonly contextValue = "semanticSchemaRegistry";
    public get iconPath(): vscode.ThemeIcon {
        return new vscode.ThemeIcon("database");
    }

    constructor(parent: AzExtParentTreeItem, public readonly registry: SchemaRegistryResource) {
        super(parent);
        this.id = registry.id;
    }

    public get label(): string {
        return this.registry.name;
    }

    public get description(): string {
        return this.registry.properties?.namespace ?? "";
    }

    public hasMoreChildrenImpl(): boolean {
        return false;
    }

    public async loadMoreChildrenImpl(): Promise<AzExtTreeItem[]> {
        return [new SchemasTreeItem(this, this.registry)];
    }
}

export class SchemasTreeItem extends AzExtParentTreeItem {
    public readonly contextValue = "semanticSchemas";
    public readonly label = "Schemas";
    public readonly childTypeLabel = "Schema";
    public get iconPath(): vscode.ThemeIcon {
        return new vscode.ThemeIcon("symbol-class");
    }

    constructor(parent: AzExtParentTreeItem, public readonly registry: SchemaRegistryResource) {
        super(parent);
    }

    public hasMoreChildrenImpl(): boolean {
        return false;
    }

    public async loadMoreChildrenImpl(): Promise<SchemaTreeItem[]> {
        return (await getClient(this).listSchemas(this.registry.id)).map((schema) =>
            new SchemaTreeItem(this, schema));
    }
}

export class SchemaTreeItem extends AzExtParentTreeItem {
    public readonly contextValue = "semanticSchema";
    public get iconPath(): vscode.ThemeIcon {
        return new vscode.ThemeIcon("symbol-class");
    }

    constructor(parent: AzExtParentTreeItem, public readonly schema: SchemaResource) {
        super(parent);
        this.id = schema.id;
    }

    public get label(): string {
        return this.schema.name;
    }

    public get description(): string {
        const properties = this.schema.properties;
        return [properties?.schemaType, properties?.format].filter(Boolean).join(" - ");
    }

    public hasMoreChildrenImpl(): boolean {
        return false;
    }

    public async loadMoreChildrenImpl(): Promise<SchemaVersionTreeItem[]> {
        return (await getClient(this).listSchemaVersions(this.schema.id)).map((version) =>
            new SchemaVersionTreeItem(this, version));
    }
}

export class SchemaVersionTreeItem extends AzExtTreeItem {
    public readonly contextValue = "semanticSchemaVersion";
    public get iconPath(): vscode.ThemeIcon {
        return new vscode.ThemeIcon("versions");
    }

    constructor(parent: AzExtParentTreeItem, public readonly version: SchemaVersionResource) {
        super(parent);
        this.id = version.id;
    }

    public get label(): string {
        return this.version.name;
    }

    public get description(): string {
        return this.version.properties?.provisioningState ?? "";
    }
}

export class NamespacesTreeItem extends AzExtParentTreeItem {
    public readonly contextValue = "semanticNamespaces";
    public readonly label = "Device Registry Namespaces";
    public readonly childTypeLabel = "Device Registry Namespace";
    public get iconPath(): vscode.ThemeIcon {
        return new vscode.ThemeIcon("group-by-ref-type");
    }

    public hasMoreChildrenImpl(): boolean {
        return false;
    }

    public async loadMoreChildrenImpl(): Promise<NamespaceTreeItem[]> {
        return (await getClient(this).listNamespaces()).map((namespace) =>
            new NamespaceTreeItem(this, namespace));
    }
}

export class NamespaceTreeItem extends AzExtParentTreeItem {
    public readonly contextValue = "semanticNamespace";
    public get iconPath(): vscode.ThemeIcon {
        return new vscode.ThemeIcon("group-by-ref-type");
    }

    constructor(parent: AzExtParentTreeItem, public readonly namespace: NamespaceResource) {
        super(parent);
        this.id = namespace.id;
    }

    public get label(): string {
        return this.namespace.name;
    }

    public get description(): string {
        return this.namespace.location ?? "";
    }

    public hasMoreChildrenImpl(): boolean {
        return false;
    }

    public async loadMoreChildrenImpl(): Promise<AzExtTreeItem[]> {
        return [new RegistryDevicesTreeItem(this, this.namespace)];
    }
}

export class RegistryDevicesTreeItem extends AzExtParentTreeItem {
    public readonly contextValue = "semanticRegistryDevices";
    public readonly label = "Registry Devices";
    public readonly childTypeLabel = "Registry Device";

    private nextLink: string | undefined;
    private readonly seenNextLinks = new Set<string>();

    public get iconPath(): vscode.ThemeIcon {
        return new vscode.ThemeIcon("device-mobile");
    }

    constructor(parent: AzExtParentTreeItem, public readonly namespace: NamespaceResource) {
        super(parent);
    }

    public hasMoreChildrenImpl(): boolean {
        return !!this.nextLink;
    }

    public async loadMoreChildrenImpl(clearCache: boolean): Promise<RegistryDeviceTreeItem[]> {
        if (clearCache) {
            this.nextLink = undefined;
            this.seenNextLinks.clear();
        }

        const page = await getClient(this).listRegistryDevicesPage(
            this.namespace.id,
            this.nextLink,
        );

        if (page.nextLink) {
            if (this.seenNextLinks.has(page.nextLink)) {
                throw new Error("Device Registry returned a repeated nextLink.");
            }
            this.seenNextLinks.add(page.nextLink);
        }

        this.nextLink = page.nextLink;
        return page.value.map((device) =>
            new RegistryDeviceTreeItem(this, device));
    }
}

export class RegistryDeviceTreeItem extends AzExtTreeItem {
    public readonly contextValue = "semanticRegistryDevice";
    public get iconPath(): vscode.ThemeIcon {
        return new vscode.ThemeIcon("device-mobile");
    }

    constructor(parent: AzExtParentTreeItem, public readonly device: RegistryDeviceResource) {
        super(parent);
        this.id = device.id;
    }

    public get label(): string {
        return this.device.name;
    }

    public get description(): string {
        const reference = this.device.properties?.deviceTypeRefs?.[0];
        return reference ? `Thing Model: ${formatSchemaVersionReference(reference)}` : "";
    }
}

function getClient(node: AzExtTreeItem): DeviceRegistryClient {
    const subscription = node.subscription;
    return new DeviceRegistryClient(
        subscription.subscriptionId,
        subscription.credentials as TokenCredential,
    );
}

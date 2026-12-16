// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.
import { IotDpsClient, ProvisioningServiceDescription } from "@azure/arm-deviceprovisioningservices";
import { TokenCredential } from "@azure/core-auth";
import * as vscode from "vscode";
import { AzExtTreeDataProvider, AzExtTreeItem, IActionContext } from "@microsoft/vscode-azext-utils";
import { BaseExplorer } from "./baseExplorer";
import { ensureLoggedIn } from "./azureAuth";
import { confirmDestructiveAction, openReadOnlyJson, withProgress } from "./common/ui";
import { Constants } from "./constants";
import { DpsEnrollmentTreeItem } from "./Nodes/DPS/DpsEnrollmentTreeItems";
import { DpsResourceTreeItem } from "./Nodes/DPS/DpsResourceTreeItem";
import { DPS_SCOPE } from "./semanticModels/constants";
import { DpsEnrollmentClient, redactEnrollment } from "./semanticModels/dpsEnrollmentClient";
import { pickSchemaVersionReference } from "./semanticModels/schemaVersionPicker";

export class DpsResourceExplorer extends BaseExplorer {
    private _dpsTreeDataProvider: AzExtTreeDataProvider;

    constructor(outputChannel: vscode.OutputChannel, dpsTreeDataProvider: AzExtTreeDataProvider) {
        super(outputChannel);
        this._dpsTreeDataProvider = dpsTreeDataProvider;
    }

    public async viewProperties(context: IActionContext, node?: DpsResourceTreeItem): Promise<void> {
        if (!node) {
            node = await this._dpsTreeDataProvider.showTreeItemPicker<DpsResourceTreeItem>("IotDps", context);
        }

        const sub = node.subscription;
        const client = new IotDpsClient(sub.credentials as TokenCredential, sub.subscriptionId);
        const matchResult = Constants.DpsResourceGroupNameRegex.exec(node.fullId);
        let dpsInfo: ProvisioningServiceDescription = null;
        if (matchResult != null) {
            const resourecGroupName = matchResult[1];
            dpsInfo = await client.iotDpsResource.get(node.dps.name, resourecGroupName);
        } else {
            dpsInfo = node.dps; // Fallback to use cached properties if regex match fails
        }
        const propertyInfo = {
            label: dpsInfo.name + "-properties",
            fullId: dpsInfo.id,
        };

        await openReadOnlyJson(propertyInfo, dpsInfo);
    }

    public async loadMore(actionContext: IActionContext, node: AzExtTreeItem): Promise<void> {
        await this._dpsTreeDataProvider.loadMore(node, actionContext);
    }

    public async refresh(actionContext: IActionContext, node?: AzExtTreeItem): Promise<void> {
        await this._dpsTreeDataProvider.refresh(actionContext, node);
    }

    public async signInForDataAccess(actionContext: IActionContext): Promise<void> {
        if (!(await ensureLoggedIn([DPS_SCOPE], true))) {
            throw new Error("Sign in for DPS data access first.");
        }
        await this._dpsTreeDataProvider.refresh(actionContext);
    }

    public async viewEnrollmentProperties(node: DpsEnrollmentTreeItem): Promise<void> {
        await requireDpsSignIn();
        const current = await this.getEnrollmentClient(node).get(node.kind, node.enrollmentId);
        await openReadOnlyJson({
            label: `${node.enrollmentId}-properties`,
            fullId: `${node.dpsResource.fullId}/${node.kind}/${node.enrollmentId}`,
        }, redactEnrollment(current));
    }

    public async assignThingModel(node: DpsEnrollmentTreeItem): Promise<void> {
        await requireDpsSignIn();
        const reference = await pickSchemaVersionReference({
            expectedSchemaType: "ThingModel",
            subscriptionId: node.subscription.subscriptionId,
            currentResourceId: node.record.deviceTypeRefs?.[0],
            allowKeep: false,
        });
        if (reference.kind !== "set") {
            return;
        }

        await withProgress(`Assigning Thing Model to '${node.enrollmentId}'...`, () =>
            this.getEnrollmentClient(node).updateDeviceTypeRefs(
                node.kind,
                node.enrollmentId,
                [reference.resourceId],
            ));
        this._outputChannel.appendLine(`[DPS] Assigned a Thing Model to '${node.enrollmentId}'.`);
        vscode.window.showInformationMessage(`Assigned a Thing Model to '${node.enrollmentId}'.`);
    }

    public async removeThingModel(node: DpsEnrollmentTreeItem): Promise<void> {
        await requireDpsSignIn();
        await confirmDestructiveAction(
            `Remove the Thing Model from '${node.enrollmentId}'?`,
            "Remove",
        );
        await withProgress(`Removing Thing Model from '${node.enrollmentId}'...`, () =>
            this.getEnrollmentClient(node).updateDeviceTypeRefs(
                node.kind,
                node.enrollmentId,
                [],
            ));
        this._outputChannel.appendLine(`[DPS] Removed the Thing Model from '${node.enrollmentId}'.`);
        vscode.window.showInformationMessage(`Removed the Thing Model from '${node.enrollmentId}'.`);
    }

    public async copyThingModel(node: DpsEnrollmentTreeItem): Promise<void> {
        const resourceId = node.record.deviceTypeRefs?.[0];
        if (!resourceId) {
            throw new Error(`'${node.enrollmentId}' does not have a Thing Model reference.`);
        }
        await vscode.env.clipboard.writeText(resourceId);
        vscode.window.showInformationMessage("Thing Model resource ID copied.");
    }

    private getEnrollmentClient(node: DpsEnrollmentTreeItem): DpsEnrollmentClient {
        const host = node.dpsResource.dps.properties?.serviceOperationsHostName;
        if (!host) {
            throw new Error(`DPS '${node.dpsResource.label}' did not return a service operations host name.`);
        }
        return new DpsEnrollmentClient(
            host,
            node.subscription.credentials as TokenCredential,
        );
    }
}

async function requireDpsSignIn(): Promise<void> {
    if (!(await ensureLoggedIn([DPS_SCOPE], true))) {
        throw new Error("Sign in for DPS data access first.");
    }
}

// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { AzExtTreeDataProvider, AzExtTreeItem, IActionContext } from "@microsoft/vscode-azext-utils";
import { DpsResourceExplorer } from "./dpsResourceExplorer";
import { DpsResourceTreeItem } from "./Nodes/DPS/DpsResourceTreeItem";
import { DpsEnrollmentTreeItem } from "./Nodes/DPS/DpsEnrollmentTreeItems";

export class AzureDpsExplorer {
    private _dpsResourceExplorer: DpsResourceExplorer;

    constructor(outputChannel: vscode.OutputChannel, dpsTreeDataProvider: AzExtTreeDataProvider) {
        this._dpsResourceExplorer = new DpsResourceExplorer(outputChannel, dpsTreeDataProvider);
    }

    public async viewProperties(actionContext: IActionContext, node?: DpsResourceTreeItem): Promise<void> {
        return this._dpsResourceExplorer.viewProperties(actionContext, node);
    }

    public async loadMore(actionContext: IActionContext, node: AzExtTreeItem): Promise<void> {
        return this._dpsResourceExplorer.loadMore(actionContext, node);
    }

    public async refresh(actionContext: IActionContext, node?: AzExtTreeItem): Promise<void> {
        return this._dpsResourceExplorer.refresh(actionContext, node);
    }

    public async signInForDataAccess(actionContext: IActionContext): Promise<void> {
        return this._dpsResourceExplorer.signInForDataAccess(actionContext);
    }

    public async viewEnrollmentProperties(node: DpsEnrollmentTreeItem): Promise<void> {
        return this._dpsResourceExplorer.viewEnrollmentProperties(node);
    }

    public async assignThingModel(node: DpsEnrollmentTreeItem): Promise<void> {
        return this._dpsResourceExplorer.assignThingModel(node);
    }

    public async removeThingModel(node: DpsEnrollmentTreeItem): Promise<void> {
        return this._dpsResourceExplorer.removeThingModel(node);
    }

    public async copyThingModel(node: DpsEnrollmentTreeItem): Promise<void> {
        return this._dpsResourceExplorer.copyThingModel(node);
    }
}

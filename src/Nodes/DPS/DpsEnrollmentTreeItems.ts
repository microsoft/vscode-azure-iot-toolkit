// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import { TokenCredential } from "@azure/core-auth";
import {
    AzExtParentTreeItem,
    AzExtTreeItem,
    IActionContext,
} from "@microsoft/vscode-azext-utils";
import * as vscode from "vscode";
import { ensureLoggedIn } from "../../azureAuth";
import { DPS_SCOPE } from "../../semanticModels/constants";
import {
    DpsEnrollmentClient,
    redactEnrollment,
} from "../../semanticModels/dpsEnrollmentClient";
import {
    DpsEnrollmentKind,
    IDpsEnrollmentRecord,
} from "../../semanticModels/models";
import { formatSchemaVersionReference } from "../../semanticModels/resourceIds";
import { DpsResourceTreeItem } from "./DpsResourceTreeItem";

export class DpsEnrollmentCollectionTreeItem extends AzExtParentTreeItem {
    public readonly childTypeLabel: string;
    public readonly contextValue: string;
    public readonly label: string;

    private continuation: string | undefined;
    private readonly seenContinuations = new Set<string>();

    constructor(
        parent: DpsResourceTreeItem,
        public readonly kind: DpsEnrollmentKind,
    ) {
        super(parent);
        const individual = kind === "enrollments";
        this.label = individual ? "Individual Enrollments" : "Enrollment Groups";
        this.childTypeLabel = individual ? "individual enrollment" : "enrollment group";
        this.contextValue = individual ? "dpsIndividualEnrollments" : "dpsEnrollmentGroups";
    }
    public get dpsResource(): DpsResourceTreeItem {
        return this.parent as DpsResourceTreeItem;
    }

    public get iconPath(): vscode.ThemeIcon {
        return new vscode.ThemeIcon(this.kind === "enrollments" ? "device-mobile" : "organization");
    }

    public hasMoreChildrenImpl(): boolean {
        return !!this.continuation;
    }

    public async loadMoreChildrenImpl(clearCache: boolean, _context: IActionContext): Promise<AzExtTreeItem[]> {
        if (clearCache) {
            this.continuation = undefined;
            this.seenContinuations.clear();
        }

        if (!(await ensureLoggedIn([DPS_SCOPE], false))) {
            return [new DpsDataSignInTreeItem(this)];
        }

        const host = this.dpsResource.dps.properties?.serviceOperationsHostName;
        if (!host) {
            throw new Error(`DPS '${this.dpsResource.label}' did not return a service operations host name.`);
        }

        const client = new DpsEnrollmentClient(
            host,
            this.subscription.credentials as TokenCredential,
        );
        const page = await client.list(this.kind, this.continuation);
        if (page.continuation) {
            if (this.seenContinuations.has(page.continuation)) {
                throw new Error("DPS returned a repeated continuation token.");
            }
            this.seenContinuations.add(page.continuation);
        }
        this.continuation = page.continuation;
        return page.items.map((record) =>
            new DpsEnrollmentTreeItem(this, redactEnrollment(record)));
    }
}

export class DpsEnrollmentTreeItem extends AzExtTreeItem {
    public readonly contextValue: string;

    constructor(
        parent: DpsEnrollmentCollectionTreeItem,
        public readonly record: IDpsEnrollmentRecord,
    ) {
        super(parent);
        this.contextValue = parent.kind === "enrollments" ? "dpsEnrollment" : "dpsEnrollmentGroup";
        this.id = this.enrollmentId;
    }

    public get collection(): DpsEnrollmentCollectionTreeItem {
        return this.parent as DpsEnrollmentCollectionTreeItem;
    }

    public get kind(): DpsEnrollmentKind {
        return this.collection.kind;
    }

    public get dpsResource(): DpsResourceTreeItem {
        return this.collection.dpsResource;
    }

    public get enrollmentId(): string {
        const id = this.kind === "enrollments" ?
            this.record.registrationId :
            this.record.enrollmentGroupId;
        return id ?? "";
    }

    public get label(): string {
        return this.enrollmentId;
    }

    public get description(): string {
        const reference = this.record.deviceTypeRefs?.[0];
        return reference ? `Thing Model: ${formatSchemaVersionReference(reference)}` : "";
    }

    public get iconPath(): vscode.ThemeIcon {
        return new vscode.ThemeIcon(this.kind === "enrollments" ? "device-mobile" : "organization");
    }
}

class DpsDataSignInTreeItem extends AzExtTreeItem {
    public readonly contextValue = "dpsDataSignIn";
    public readonly label = "Sign in for DPS data access...";

    public get commandId(): string {
        return "azure-iot-dps.signInForDataAccess";
    }

    constructor(parent: AzExtParentTreeItem) {
        super(parent);
    }
}

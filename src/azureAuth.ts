// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import { TokenCredential, AccessToken } from "@azure/core-auth";
import { SubscriptionClient, Subscription, TenantIdDescription } from "@azure/arm-subscriptions";
import * as vscode from "vscode";

export const AZURE_SCOPES = ["https://management.azure.com/.default"];

/**
 * Gets a session issued by the given tenant for the signed-in account.
 * Without a tenant, VS Code issues tokens for the account's home tenant.
 */
async function getTenantSession(
    scopes: string[],
    tenantId: string | undefined,
    options: vscode.AuthenticationGetSessionOptions,
): Promise<vscode.AuthenticationSession | undefined> {
    const homeSession = await vscode.authentication.getSession("microsoft", scopes, { createIfNone: false });
    if (!homeSession || !tenantId) {
        return homeSession;
    }
    return vscode.authentication.getSession("microsoft", [...scopes, `VSCODE_TENANT:${tenantId}`], { ...options, account: homeSession.account });
}

/**
 * TokenCredential backed by VS Code's built-in Microsoft authentication provider.
 * Replaces the old azure-account extension dependency.
 */
export class VSCodeTokenCredential implements TokenCredential {
    constructor(private readonly tenantId?: string) {
    }

    async getToken(scopes: string | string[]): Promise<AccessToken> {
        const scopeArray = Array.isArray(scopes) ? scopes : [scopes];
        const session = await getTenantSession(scopeArray, this.tenantId, { silent: true });
        if (!session) {
            throw new Error("Not signed in to Azure. Please sign in first.");
        }
        return {
            token: session.accessToken,
            // VS Code sessions don't expose expiry; use conservative TTL under typical 1hr Azure AD lifetime
            expiresOnTimestamp: Date.now() + 55 * 60 * 1000,
        };
    }
}

/**
 * Ensures the user is signed in to Azure via VS Code's Microsoft auth provider.
 * Prompts for login if no session exists.
 * @returns true if a session exists after the call
 */
export async function ensureLoggedIn(): Promise<boolean> {
    let session = await vscode.authentication.getSession("microsoft", AZURE_SCOPES, { createIfNone: false });
    if (!session) {
        session = await vscode.authentication.getSession("microsoft", AZURE_SCOPES, { createIfNone: true });
    }
    return !!session;
}

/**
 * Prompts for sign-in to a tenant that could not be read silently.
 */
export async function signInToTenant(tenantId: string): Promise<void> {
    await getTenantSession(AZURE_SCOPES, tenantId, { forceNewSession: true });
}

/**
 * Gets a TokenCredential for Azure management operations.
 * @param tenantId The tenant that owns the resources. Defaults to the account's home tenant.
 */
export function getCredential(tenantId?: string): VSCodeTokenCredential {
    return new VSCodeTokenCredential(tenantId);
}

export interface AzureSubscriptionInfo {
    subscription: Subscription;
    /** The tenant the subscription was listed from, which its credential must target. */
    tenantId: string;
    credential: TokenCredential;
}

export interface InaccessibleTenant {
    tenantId: string;
    displayName: string;
    reason: string;
}

export interface AzureSubscriptionList {
    subscriptions: AzureSubscriptionInfo[];
    inaccessibleTenants: InaccessibleTenant[];
}

/**
 * Lists the subscriptions in every tenant the signed-in account belongs to.
 * ARM returns only the subscriptions of the tenant that issued the token, so each tenant is queried separately.
 */
export async function getSubscriptions(): Promise<AzureSubscriptionList> {
    const tenants: TenantIdDescription[] = [];
    for await (const tenant of new SubscriptionClient(getCredential()).tenants.list()) {
        tenants.push(tenant);
    }

    const inaccessibleTenants: InaccessibleTenant[] = [];
    const subscriptionsByTenant = await Promise.all(tenants.map(async ({ tenantId, displayName }) => {
        const credential = getCredential(tenantId);
        const found: AzureSubscriptionInfo[] = [];
        try {
            for await (const subscription of new SubscriptionClient(credential).subscriptions.list()) {
                found.push({ subscription, tenantId, credential });
            }
        } catch (err) {
            inaccessibleTenants.push({
                tenantId,
                displayName: displayName || tenantId,
                reason: err instanceof Error ? err.message : String(err),
            });
        }
        return found;
    }));

    // A delegated subscription is listed by more than one tenant
    const subscriptions = new Map<string, AzureSubscriptionInfo>();
    for (const info of subscriptionsByTenant.reduce((all, found) => all.concat(found), [])) {
        if (!subscriptions.has(info.subscription.subscriptionId)) {
            subscriptions.set(info.subscription.subscriptionId, info);
        }
    }
    return { subscriptions: Array.from(subscriptions.values()), inaccessibleTenants };
}

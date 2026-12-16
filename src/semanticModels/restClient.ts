// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import { TokenCredential } from "@azure/core-auth";
import axios, { AxiosRequestConfig, AxiosResponse, Method } from "axios";

const MAX_RETRIES = 3;
const DEFAULT_RETRY_MS = 1000;
const ARM_POLL_INTERVAL_MS = 5000;
const ARM_POLL_TIMEOUT_MS = 20 * 60 * 1000;

export interface IRestResponse<T> {
    status: number;
    body: T;
    headers: Record<string, string>;
}
export interface IRequestOptions {
    apiVersion?: string;
    body?: unknown;
    headers?: Record<string, string>;
    expectedStatuses?: number[];
    signal?: AbortSignal;
}

export class SemanticModelError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly code?: string,
        public readonly responseBody?: unknown,
    ) {
        super(message);
        this.name = "SemanticModelError";
    }
}

export class SemanticRestClient {
    private readonly baseOrigin: string;

    constructor(
        private readonly baseUrl: string,
        private readonly credential: TokenCredential,
        private readonly scope: string,
    ) {
        const parsed = new URL(baseUrl);
        if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
            throw new Error(`Semantic Model endpoint must be a credential-free HTTPS origin: '${baseUrl}'.`);
        }
        this.baseOrigin = parsed.origin;
    }

    public async request<T>(
        method: Method,
        pathOrUrl: string,
        options: IRequestOptions = {},
    ): Promise<IRestResponse<T>> {
        const url = this.buildUrl(pathOrUrl, options.apiVersion);
        const token = await this.credential.getToken(this.scope);
        if (!token) {
            throw new SemanticModelError("Unable to acquire an access token.");
        }

        const config: AxiosRequestConfig = {
            url,
            method,
            data: options.body,
            headers: {
                Authorization: `Bearer ${token.token}`,
                Accept: "application/json",
                "x-ms-useragent": "azure-iot-toolkit/2.18.0 semantic-models-preview",
                ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
                ...options.headers,
            },
            maxRedirects: 0,
            signal: options.signal,
            validateStatus: () => true,
        };

        let response: AxiosResponse;
        for (let attempt = 0; ; attempt++) {
            try {
                response = await axios.request(config);
            } catch (error) {
                if (attempt < MAX_RETRIES && !options.signal?.aborted) {
                    await delay(DEFAULT_RETRY_MS);
                    continue;
                }
                const message = options.signal?.aborted ?
                    "Semantic Model request was canceled." :
                    (error instanceof Error ? error.message : "Semantic Model request failed.");
                throw new SemanticModelError(message);
            }
            if (!this.shouldRetry(response.status) || attempt >= MAX_RETRIES) {
                break;
            }
            await delay(this.getRetryDelay(response));
        }

        const expected = options.expectedStatuses ?? [200];
        if (!expected.includes(response.status)) {
            throw createServiceError(response);
        }

        return {
            status: response.status,
            body: response.data as T,
            headers: normalizeHeaders(response),
        };
    }

    public async requestArmOperation<T>(
        method: Method,
        resourcePath: string,
        options: IRequestOptions = {},
    ): Promise<T> {
        const initial = await this.request<T>(method, resourcePath, {
            ...options,
            expectedStatuses: options.expectedStatuses ?? [200, 201, 202, 204],
        });

        const pollingUrl = initial.headers["azure-asyncoperation"] ||
            initial.headers["operation-location"] ||
            initial.headers.location;
        const initialStatus = getOperationStatus(initial.body as unknown as Record<string, unknown>);
        if (initialStatus === "failed" || initialStatus === "canceled" || initialStatus === "cancelled") {
            throw createBodyError(initial.body, initial.status);
        }
        if (!pollingUrl && initial.status !== 202 &&
            (!initialStatus || initialStatus === "succeeded")) {
            return initial.body;
        }

        const startedAt = Date.now();
        let retryAfter = parseRetryAfter(initial.headers["retry-after"]) ?? ARM_POLL_INTERVAL_MS;
        let nextUrl = pollingUrl || resourcePath;
        while (Date.now() - startedAt < ARM_POLL_TIMEOUT_MS) {
            await delay(retryAfter);
            let pollResponse: IRestResponse<Record<string, unknown>>;
            try {
                pollResponse = await this.request<Record<string, unknown>>("GET", nextUrl, {
                    apiVersion: options.apiVersion,
                    expectedStatuses: method === "DELETE" ? [200, 201, 202, 204, 404] : [200, 201, 202],
                    signal: options.signal,
                });
            } catch (error) {
                if (method === "DELETE" && error instanceof SemanticModelError && error.statusCode === 404) {
                    return undefined;
                }
                if (method !== "DELETE" && nextUrl === resourcePath &&
                    error instanceof SemanticModelError && error.statusCode === 404) {
                    continue;
                }
                throw error;
            }

            if (method === "DELETE" && pollResponse.status === 404) {
                return undefined;
            }

            const status = getOperationStatus(pollResponse.body);
            if (status === "failed" || status === "canceled" || status === "cancelled") {
                throw createBodyError(pollResponse.body, pollResponse.status);
            }
            if (status === "succeeded") {
                if (method === "DELETE") {
                    return undefined;
                }
                return (await this.request<T>("GET", resourcePath, {
                    apiVersion: options.apiVersion,
                    signal: options.signal,
                })).body;
            }

            if (method !== "DELETE" && !status &&
                pollResponse.status === 200 && nextUrl === resourcePath) {
                return pollResponse.body as T;
            }
            nextUrl = pollResponse.headers["azure-asyncoperation"] ||
                pollResponse.headers["operation-location"] ||
                pollResponse.headers.location ||
                nextUrl;
            retryAfter = parseRetryAfter(pollResponse.headers["retry-after"]) ?? ARM_POLL_INTERVAL_MS;
        }

        throw new SemanticModelError(`Azure operation did not complete within ${ARM_POLL_TIMEOUT_MS / 60000} minutes.`);
    }

    private buildUrl(pathOrUrl: string, apiVersion?: string): string {
        const url = new URL(pathOrUrl, `${this.baseUrl.replace(/\/+$/, "")}/`);
        if (url.origin !== this.baseOrigin) {
            throw new SemanticModelError(`Refusing to send credentials to '${url.origin}'.`);
        }
        if (apiVersion && !url.searchParams.has("api-version")) {
            url.searchParams.set("api-version", apiVersion);
        }
        return url.toString();
    }

    private shouldRetry(status: number): boolean {
        return status === 408 || status === 429 || status >= 500;
    }

    private getRetryDelay(response: AxiosResponse): number {
        const retryAfter = response.headers?.["retry-after"];
        return parseRetryAfter(retryAfter) ?? DEFAULT_RETRY_MS;
    }
}

function normalizeHeaders(response: AxiosResponse): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(response.headers ?? {})) {
        if (value !== undefined) {
            result[key.toLowerCase()] = String(value);
        }
    }
    return result;
}

function getOperationStatus(body: Record<string, unknown>): string | undefined {
    const status = body?.status ||
        (body?.properties as Record<string, unknown> | undefined)?.provisioningState;
    return typeof status === "string" ? status.toLowerCase() : undefined;
}

function createServiceError(response: AxiosResponse): SemanticModelError {
    return createBodyError(response.data, response.status, response.statusText);
}

function createBodyError(body: unknown, statusCode?: number, fallback?: string): SemanticModelError {
    const errorBody = body as {
        error?: {
            code?: string;
            message?: string;
        };
        code?: string;
        message?: string;
    } | undefined;
    const code = errorBody?.error?.code ?? errorBody?.code;
    const message = errorBody?.error?.message ?? errorBody?.message ?? fallback ??
        `Semantic Model request failed with status ${statusCode}.`;
    return new SemanticModelError(message, statusCode, code, body);
}

function parseRetryAfter(value: unknown): number | undefined {
    if (typeof value !== "string" && typeof value !== "number") {
        return undefined;
    }
    const seconds = Number(value);
    if (Number.isFinite(seconds)) {
        return Math.max(0, seconds * 1000);
    }
    const date = Date.parse(String(value));
    return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

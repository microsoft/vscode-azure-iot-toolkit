// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { pickOne } from "../common/ui";
import {
    equalsIgnoreCase,
    getSelectedHub,
    updateHubRouting,
} from "./hubRouting";
import {
    MessagePayloadFormat,
    SemanticEndpointCollection,
    SemanticRoutingEndpoints,
} from "../semanticModels/models";

export interface IMessagePayloadFormatTarget {
    name: string;
    endpointCollection: SemanticEndpointCollection;
    messagePayloadFormat?: MessagePayloadFormat;
}
export async function setMessagePayloadFormat(
    outputChannel: vscode.OutputChannel,
    target: IMessagePayloadFormatTarget,
): Promise<void> {
    const formats: MessagePayloadFormat[] = ["DOObservationV1", "None"];
    const selectedFormat = (await pickOne(
        formats.map((format) => ({
            label: format,
            description: format === target.messagePayloadFormat ? "current" : undefined,
        })),
        "Select the message payload format",
    )).label as MessagePayloadFormat;
    await updateEndpointFormat(outputChannel, target, selectedFormat);
}

export async function resetMessagePayloadFormat(
    outputChannel: vscode.OutputChannel,
    target: IMessagePayloadFormatTarget,
): Promise<void> {
    await updateEndpointFormat(outputChannel, target, "None");
}

async function updateEndpointFormat(
    outputChannel: vscode.OutputChannel,
    target: IMessagePayloadFormatTarget,
    format: MessagePayloadFormat,
): Promise<void> {
    const selected = await getSelectedHub();
    await updateHubRouting(selected, `Updating endpoint '${target.name}'...`, (routing) => {
        const endpoints = routing.endpoints as SemanticRoutingEndpoints | undefined;
        const endpoint = endpoints?.[target.endpointCollection]?.find(
            (item) => equalsIgnoreCase(item.name, target.name),
        );
        if (!endpoint) {
            throw new Error(`Endpoint '${target.name}' no longer exists on IoT Hub '${selected.hubName}'.`);
        }
        endpoint.messagePayloadFormat = format;
    });

    outputChannel.appendLine(
        `[MessageEndpoint] Set '${target.name}' message payload format to '${format}' on IoT Hub '${selected.hubName}'.`,
    );
    vscode.window.showInformationMessage(`Endpoint '${target.name}' message payload format set to '${format}'.`);
}

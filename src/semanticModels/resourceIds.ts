// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

export function formatSchemaVersionReference(resourceId?: string): string {
    if (!resourceId) {
        return "None";
    }
    const schema = getResourceSegment(resourceId, "schemas");
    const version = getResourceSegment(resourceId, "schemaVersions");
    return schema && version ? `${schema}/${version}` : resourceId;
}
export function getResourceGroupName(resourceId: string): string | undefined {
    return getResourceSegment(resourceId, "resourceGroups");
}

function getResourceSegment(resourceId: string, type: string): string | undefined {
    const segments = resourceId.split("/").filter(Boolean);
    const index = segments.findIndex((segment) => segment.toLowerCase() === type.toLowerCase());
    const value = index >= 0 ? segments[index + 1] : undefined;
    return value ? decodeURIComponent(value) : undefined;
}

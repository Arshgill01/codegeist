import crypto from 'node:crypto';
import type { Template, TemplateStep, TemplateVersion } from '../domain/types';
import {
  createImmutableTemplateVersion,
  getTemplate,
  getTemplateVersion,
  listTemplateVersions,
  listTemplates,
  saveTemplate,
} from '../storage/store';

export interface CreateTemplateInput {
  name: string;
  description: string;
  ownerAccountId: string;
  isExample?: boolean;
  steps: Array<{
    stepId?: string;
    title: string;
    dueOffsetDays: number | null;
    required?: boolean;
  }>;
}

export async function createTemplate(input: CreateTemplateInput): Promise<{
  template: Template;
  version: TemplateVersion;
}> {
  const now = new Date().toISOString();
  const id = `tpl-${crypto.randomUUID()}`;

  if (!input.name.trim()) {
    throw new Error('Template name is required.');
  }
  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    throw new Error('Template must contain at least one step.');
  }

  const seenIds = new Set<string>();
  const steps: TemplateStep[] = input.steps.map((s) => {
    const title = (s.title ?? '').trim();
    if (!title) {
      throw new Error('Every step must have a non-empty title.');
    }
    if (s.dueOffsetDays !== null && !Number.isInteger(s.dueOffsetDays)) {
      throw new Error(`Invalid dueOffsetDays for step "${title}": must be an integer or null.`);
    }
    const stepId = s.stepId?.trim() || `step-${crypto.randomUUID()}`;
    if (seenIds.has(stepId)) {
      throw new Error(`Duplicate stepId "${stepId}" in template.`);
    }
    seenIds.add(stepId);
    return {
      stepId,
      title,
      dueOffsetDays: s.dueOffsetDays,
      required: s.required ?? true,
    };
  });

  const template: Template = {
    id,
    name: input.name.trim(),
    description: (input.description ?? '').trim(),
    ownerAccountId: input.ownerAccountId,
    latestVersion: 1,
    isExample: input.isExample,
    createdAt: now,
    updatedAt: now,
  };

  const version: TemplateVersion = {
    templateId: id,
    version: 1,
    summaryOfChange: 'Initial template version',
    steps,
    createdAt: now,
    createdBy: input.ownerAccountId,
  };

  await createImmutableTemplateVersion(version);
  await saveTemplate(template);
  return { template, version };
}

export interface PublishTemplateVersionInput {
  templateId: string;
  actorAccountId: string;
  summaryOfChange: string;
  steps: Array<{
    stepId?: string;
    title: string;
    dueOffsetDays: number | null;
    required?: boolean;
    retired?: boolean;
  }>;
}

export async function publishTemplateVersion(input: PublishTemplateVersionInput): Promise<{
  template: Template;
  version: TemplateVersion;
}> {
  const template = await getTemplate(input.templateId);
  if (!template) {
    throw new Error(`Template "${input.templateId}" not found.`);
  }
  if (template.ownerAccountId !== input.actorAccountId) {
    throw new Error('Only the template owner can publish new versions.');
  }

  const prev = await getTemplateVersion(template.id, template.latestVersion);
  const existingIds = new Set((prev?.steps ?? []).map((s) => s.stepId));
  const seenIds = new Set<string>();

  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    throw new Error('Template version must contain at least one step.');
  }

  const nextSteps: TemplateStep[] = input.steps.map((s) => {
    const title = (s.title ?? '').trim();
    if (!title) {
      throw new Error('Every step must have a non-empty title.');
    }
    if (s.dueOffsetDays !== null && !Number.isInteger(s.dueOffsetDays)) {
      throw new Error(`Invalid dueOffsetDays for step "${title}": must be an integer or null.`);
    }
    const stepId = s.stepId?.trim() || `step-${crypto.randomUUID()}`;
    if (seenIds.has(stepId)) {
      throw new Error(`Duplicate stepId "${stepId}" in template version.`);
    }
    seenIds.add(stepId);
    return {
      stepId,
      title,
      dueOffsetDays: s.dueOffsetDays,
      required: s.required ?? true,
      ...(s.retired ? { retired: true } : {}),
    };
  });

  // Preserve any previously known steps that were omitted as explicitly retired (never lose stepId history)
  for (const prevStep of prev?.steps ?? []) {
    if (!seenIds.has(prevStep.stepId) && existingIds.has(prevStep.stepId)) {
      nextSteps.push({
        ...prevStep,
        retired: true,
      });
    }
  }

  const now = new Date().toISOString();
  const nextVersionNum = template.latestVersion + 1;
  const nextVersion: TemplateVersion = {
    templateId: template.id,
    version: nextVersionNum,
    summaryOfChange: input.summaryOfChange.trim() || `Published v${nextVersionNum}`,
    steps: nextSteps,
    createdAt: now,
    createdBy: input.actorAccountId,
  };

  try {
    await createImmutableTemplateVersion(nextVersion);
  } catch (err) {
    const existing = await getTemplateVersion(template.id, nextVersionNum);
    if (existing) {
      throw new Error(
        `Template version v${nextVersionNum} was published concurrently. Refresh and try again.`,
      );
    }
    throw err;
  }

  const updatedTemplate: Template = {
    ...template,
    latestVersion: nextVersionNum,
    updatedAt: now,
  };

  await saveTemplate(updatedTemplate);
  return { template: updatedTemplate, version: nextVersion };
}

export async function getAllTemplatesWithLatest(): Promise<
  Array<{ template: Template; latestVersion: TemplateVersion; versions: TemplateVersion[] }>
> {
  const templates = await listTemplates();
  const results = await Promise.all(
    templates.map(async (template) => {
      const versions = await listTemplateVersions(template);
      const latestVersion =
        versions.find((v) => v.version === template.latestVersion) ?? versions[versions.length - 1];
      return latestVersion ? { template, latestVersion, versions } : null;
    }),
  );
  return results.filter((r): r is NonNullable<typeof r> => Boolean(r));
}

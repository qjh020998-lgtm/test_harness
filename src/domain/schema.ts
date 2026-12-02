/**
 * 工具参数与返回值的 schema 契约。
 *
 * 这里只实现契约需要的最小 JSON Schema 子集：对象、数组、字符串（带枚举）、
 * 数字／整数、布尔与 null。校验结果统一为可序列化的问题列表，便于直接放进
 * 工具调用的结构化错误里。
 */

export interface SchemaIssue {
  /** 相对根节点的位置，例如 `$.path` 或 `$.tags[0]`。 */
  readonly path: string
  readonly message: string
}

export interface ObjectSchema {
  readonly type: 'object'
  readonly properties: Readonly<Record<string, Schema>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean
}

export interface ArraySchema {
  readonly type: 'array'
  readonly items: Schema
}

export interface StringSchema {
  readonly type: 'string'
  readonly enum?: readonly string[]
}

export interface NumberSchema {
  readonly type: 'number' | 'integer'
}

export interface BooleanSchema {
  readonly type: 'boolean'
}

export interface NullSchema {
  readonly type: 'null'
}

export type Schema =
  | ObjectSchema
  | ArraySchema
  | StringSchema
  | NumberSchema
  | BooleanSchema
  | NullSchema

export const ROOT_PATH = '$'

/** 校验 `value` 是否符合 `schema`，返回全部问题（空数组表示通过）。 */
export function validate(schema: Schema, value: unknown, path: string = ROOT_PATH): SchemaIssue[] {
  switch (schema.type) {
    case 'object':
      return validateObject(schema, value, path)
    case 'array':
      return validateArray(schema, value, path)
    case 'string':
      return validateString(schema, value, path)
    case 'number':
    case 'integer':
      return validateNumber(schema, value, path)
    case 'boolean':
      return value === true || value === false ? [] : [{ path, message: 'expected boolean' }]
    case 'null':
      return value === null ? [] : [{ path, message: 'expected null' }]
  }
}

function validateObject(schema: ObjectSchema, value: unknown, path: string): SchemaIssue[] {
  if (!isRecord(value)) {
    return [{ path, message: 'expected object' }]
  }

  const issues: SchemaIssue[] = []
  for (const [key, item] of Object.entries(value)) {
    const propertySchema = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined
    if (propertySchema) {
      issues.push(...validate(propertySchema, item, `${path}.${key}`))
    } else if (schema.additionalProperties !== true) {
      issues.push({ path: `${path}.${key}`, message: `unexpected property "${key}"` })
    }
  }

  for (const key of schema.required ?? []) {
    if (!Object.prototype.propertyIsEnumerable.call(value, key)) {
      issues.push({ path: `${path}.${key}`, message: `missing required property "${key}"` })
    }
  }

  return issues
}

function validateArray(schema: ArraySchema, value: unknown, path: string): SchemaIssue[] {
  if (!Array.isArray(value)) {
    return [{ path, message: 'expected array' }]
  }

  const issues: SchemaIssue[] = []
  for (let index = 0; index < value.length; index += 1) {
    issues.push(...validate(schema.items, value[index], `${path}[${index}]`))
  }
  return issues
}

function validateString(schema: StringSchema, value: unknown, path: string): SchemaIssue[] {
  if (typeof value !== 'string') {
    return [{ path, message: 'expected string' }]
  }

  if (schema.enum && !schema.enum.includes(value)) {
    return [{ path, message: `expected one of: ${schema.enum.join(', ')}` }]
  }

  return []
}

function validateNumber(schema: NumberSchema, value: unknown, path: string): SchemaIssue[] {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return [{ path, message: 'expected number' }]
  }

  if (schema.type === 'integer' && !Number.isInteger(value)) {
    return [{ path, message: 'expected integer' }]
  }

  return []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

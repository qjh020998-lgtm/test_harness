import { describe, expect, it } from 'vitest'

import { validate, type Schema } from '../src/domain/schema.js'

describe('validate', () => {
  it('accepts a value that matches an object schema', () => {
    const schema: Schema = {
      type: 'object',
      properties: {
        path: { type: 'string' },
        line: { type: 'integer' },
        tags: { type: 'array', items: { type: 'string' } },
        meta: { type: 'object', properties: { stable: { type: 'boolean' } }, required: ['stable'] },
      },
      required: ['path'],
    }

    expect(validate(schema, { path: 'a.ts', line: 3, tags: ['x'], meta: { stable: true } })).toEqual([])
  })

  it('reports a non-object value for an object schema', () => {
    const schema: Schema = { type: 'object', properties: {} }

    expect(validate(schema, ['not', 'an', 'object'])).toEqual([{ path: '$', message: 'expected object' }])
    expect(validate(schema, null)).toEqual([{ path: '$', message: 'expected object' }])
    expect(validate(schema, 'text')).toEqual([{ path: '$', message: 'expected object' }])
  })

  it('reports a missing required property with its path', () => {
    const schema: Schema = {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    }

    expect(validate(schema, { path: 'a.ts' })).toEqual([
      { path: '$.content', message: 'missing required property "content"' },
    ])
  })

  it('accepts an object schema without required entries', () => {
    const schema: Schema = { type: 'object', properties: { note: { type: 'string' } } }

    expect(validate(schema, {})).toEqual([])
  })

  it('rejects an undeclared property with the same name as an inherited schema key', () => {
    const schema: Schema = { type: 'object', properties: {} }

    expect(validate(schema, { constructor: 'unexpected' })).toEqual([
      { path: '$.constructor', message: 'unexpected property "constructor"' },
    ])
  })

  it('reports an unexpected property unless additionalProperties is allowed', () => {
    const strict: Schema = { type: 'object', properties: { path: { type: 'string' } } }
    const open: Schema = { type: 'object', properties: { path: { type: 'string' } }, additionalProperties: true }

    expect(validate(strict, { path: 'a.ts', extra: 1 })).toEqual([
      { path: '$.extra', message: 'unexpected property "extra"' },
    ])
    expect(validate(open, { path: 'a.ts', extra: 1 })).toEqual([])
  })

  it('reports a non-array value for an array schema', () => {
    const schema: Schema = { type: 'array', items: { type: 'string' } }

    expect(validate(schema, 'a.ts')).toEqual([{ path: '$', message: 'expected array' }])
  })

  it('reports the index path of an invalid array item', () => {
    const schema: Schema = { type: 'array', items: { type: 'integer' } }

    expect(validate(schema, [1, 2.5, 3])).toEqual([{ path: '$[1]', message: 'expected integer' }])
  })

  it('rejects a sparse array in a string array schema', () => {
    expect(validate({ type: 'array', items: { type: 'string' } }, Array<string>(1))).toEqual([
      { path: '$[0]', message: 'expected string' },
    ])
  })

  it('reports a non-string value for a string schema', () => {
    expect(validate({ type: 'string' }, 42)).toEqual([{ path: '$', message: 'expected string' }])
  })

  it('reports a string outside the declared enum', () => {
    const schema: Schema = { type: 'string', enum: ['plan', 'explore'] }

    expect(validate(schema, 'diagnose')).toEqual([
      { path: '$', message: 'expected one of: plan, explore' },
    ])
    expect(validate(schema, 'plan')).toEqual([])
  })

  it('reports non-finite and non-integer numbers', () => {
    expect(validate({ type: 'number' }, Number.NaN)).toEqual([{ path: '$', message: 'expected number' }])
    expect(validate({ type: 'number' }, Number.POSITIVE_INFINITY)).toEqual([
      { path: '$', message: 'expected number' },
    ])
    expect(validate({ type: 'number' }, 1.5)).toEqual([])
  })

  it('reports a non-integer value only for integer schemas', () => {
    expect(validate({ type: 'integer' }, 1.5)).toEqual([{ path: '$', message: 'expected integer' }])
    expect(validate({ type: 'integer' }, 2)).toEqual([])
  })

  it('accepts booleans only for a boolean schema', () => {
    expect(validate({ type: 'boolean' }, false)).toEqual([])
    expect(validate({ type: 'boolean' }, 'false')).toEqual([{ path: '$', message: 'expected boolean' }])
  })

  it('accepts null only for a null schema', () => {
    expect(validate({ type: 'null' }, null)).toEqual([])
    expect(validate({ type: 'null' }, 0)).toEqual([{ path: '$', message: 'expected null' }])
  })
})

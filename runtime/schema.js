// Validate the object schema before advertising a partner capability.
export function validParameters(schema) {
  return schema?.type === "object" &&
    (schema.required === undefined || (Array.isArray(schema.required) && schema.required.every(k => typeof k === "string"))) &&
    (schema.properties === undefined || (schema.properties !== null && typeof schema.properties === "object" && !Array.isArray(schema.properties)));
}

// Tiny JSON Schema checker: enough for tool arguments (type, required, enum,
// properties, items, minimum, maximum, maxLength, additionalProperties:false).
// Returns a list of plain-English errors; an empty list means the value is OK.
export function checkSchema(schema, value, path = "args") {
  const errors = [];
  if (!schema || typeof schema !== "object") return errors;
  const t = schema.type;
  const typeOk = {
    object: (v) => v !== null && typeof v === "object" && !Array.isArray(v),
    array: Array.isArray,
    string: (v) => typeof v === "string",
    number: (v) => typeof v === "number" && Number.isFinite(v),
    integer: Number.isInteger,
    boolean: (v) => typeof v === "boolean",
  };
  if (t && typeOk[t] && !typeOk[t](value)) {
    errors.push(`${path} must be ${t}`);
    return errors;
  }
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path} must be one of ${schema.enum.join(", ")}`);
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path} must be >= ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path} must be <= ${schema.maximum}`);
  }
  if (typeof value === "string" && schema.maxLength !== undefined && value.length > schema.maxLength) {
    errors.push(`${path} is longer than ${schema.maxLength} characters`);
  }
  if (t === "object") {
    const props = schema.properties || {};
    for (const key of schema.required || []) {
      if (!Object.hasOwn(value, key) || value[key] === undefined) errors.push(`${path}.${key} is required`);
    }
    for (const [key, v] of Object.entries(value)) {
      if (Object.hasOwn(props, key)) errors.push(...checkSchema(props[key], v, `${path}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${path}.${key} is not allowed`);
    }
  }
  if (t === "array" && schema.items) value.forEach((v, i) => errors.push(...checkSchema(schema.items, v, `${path}[${i}]`)));
  return errors;
}

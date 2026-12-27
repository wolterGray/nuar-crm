// Older API responses include metadata from the previous edit in the stored payload.
export function serviceWriteFields(service, reviewed) {
  const fields = {...service};
  delete fields.payload;
  delete fields.updatedAt;
  delete fields.expectedUpdatedAt;
  const version = reviewed?.updatedAt ?? service.expectedUpdatedAt ?? service.updatedAt;
  if (version) fields.expectedUpdatedAt = version;
  return fields;
}

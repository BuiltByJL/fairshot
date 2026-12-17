// Counselor Desk site action: reads the student card shown on this page.
export function createCounselorActions({ getStudent }) {
  return {
    get_student_context: {
      description: "Read the student card on this page: grade and interests (no private data).",
      effect: "read",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      handler: async () => getStudent(),
    },
  };
}

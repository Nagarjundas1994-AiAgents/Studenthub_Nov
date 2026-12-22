import cds from '@sap/cds';

export default class ExternalToolsService extends cds.ApplicationService {
  async init() {
    // StudentService owns the external-agent wiring (URL, shared secret,
    // timeout, 400/502 mapping in askExternalAgent / askCourseHelper).
    // These tools only forward the call in the caller's request context.
    const studentService = await cds.connect.to('StudentService');

    this.on('ask_external_agent', (req) => {
      return studentService.send('askExternalAgent', {
        question: req.data.question
      });
    });

    this.on('ask_course_helper', (req) => {
      const { task, material, courseTitle, level } = req.data;
      // Task default + allow-list live in StudentService.askCourseHelper.
      return studentService.send('askCourseHelper', {
        ...(task ? { task } : {}),
        material,
        courseTitle,
        level
      });
    });

    return super.init();
  }
}

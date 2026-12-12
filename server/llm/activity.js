// Only send allowlisted descriptions to the UI. Tool arguments and model
// reasoning stay in the provider process.
export function jobActivity(ctx) {
  if (!ctx) return {};
  let thinkingAt;
  const stop = () => {
    if (thinkingAt == null) return;
    const durationMs = Date.now() - thinkingAt;
    thinkingAt = undefined;
    ctx.progress('Thinking finished', { thinkingMs: durationMs });
  };
  return {
    onPreview: ctx.emit,
    onEvent(event) {
      if (event.type === 'thinking') {
        if (event.active && thinkingAt == null) {
          thinkingAt = Date.now();
          ctx.progress('Thinking', { thinking: true });
        } else if (!event.active) stop();
        return;
      }
      if (event.type === 'progress') {
        stop();
        ctx.progress(event.msg);
        return;
      }
      if (event.type !== 'tool' || event.name === 'StructuredOutput') return;
      stop();
      const filename = String(event.input?.file_path || '').replaceAll('\\','/');
      const answer = filename.match(/(?:^|\/)answer-(\d+)\.png$/i);
      const page = filename.match(/\/pages\/(\d+)\.png$/i);
      const msg = answer ? 'Opening answer image ' + Number(answer[1])
        : page ? 'Opening course page ' + Number(page[1])
        : /^(Read|imageView|view_image|image_view)$/i.test(event.name) ? 'Opening a reference file'
        : /^(Grep|Glob|fileSearch)$/i.test(event.name) ? 'Searching course files'
        : /^(Bash|commandExecution|command_execution)$/i.test(event.name) ? 'Running a local command'
        : 'Using a tutor tool';
      ctx.emit({ type: 'tool', msg });
    },
  };
}

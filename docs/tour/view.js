// Keep only public guide choices in the URL. A file URL can change its
// fragment even in browsers that reject a query edit on the local path.
globalThis.tourView = {
  read(location, actions) {
    const fragment = location.hash.slice(1).split('?');
    const params = new URLSearchParams(
      location.protocol === 'file:' && fragment.length === 2 ? fragment[1] : location.search,
    );
    const choice = (key, allowed) => {
      const values = params.getAll(key);
      return values.length === 1 && allowed.includes(values[0]) ? values[0] : allowed[0];
    };
    const sections = [
      'top',
      'main',
      'scenario',
      'delivery',
      'warehouse',
      'design',
      'capacity',
      'offline',
      'run',
    ];
    return {
      lang: choice('lang', ['zh', 'en']),
      scene: choice('scene', actions),
      step: choice('step', ['start', 'scans', 'final']),
      mode: choice('mode', ['pressure', 'idle']),
      section: sections.includes(fragment[0]) ? fragment[0] : 'top',
    };
  },
  link(protocol, { lang, scene, step, mode, section }) {
    const options = new URLSearchParams({ lang, scene, step, mode });
    const anchor = `#${section}`;
    return protocol === 'file:' ? `${anchor}?${options}` : `?${options}${anchor}`;
  },
};

const VIDEO_SRC = /\.(mp4|webm|ogg)(\?.*)?$/i;

type HastNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

const isVideoSrc = (src: unknown): src is string =>
  typeof src === 'string' && VIDEO_SRC.test(src);

const transformImagesToVideos = (node: HastNode) => {
  if (node.type === 'element' && node.tagName === 'img' && isVideoSrc(node.properties?.src)) {
    // The markdown title doubles as the poster: ![alt](video.mp4 "poster.jpg")
    const { src, alt, title } = node.properties ?? {};

    node.tagName = 'video';
    node.properties = {
      src,
      controls: true,
      playsinline: true,
      preload: 'metadata'
    };

    if (typeof title === 'string' && title.length > 0) {
      node.properties.poster = title;
    }

    if (typeof alt === 'string' && alt.length > 0) {
      node.properties['aria-label'] = alt;
    }

    node.children = [];
  }

  node.children?.forEach(transformImagesToVideos);
};

export const rehypeMarkdownVideo = () => (tree: HastNode) => {
  transformImagesToVideos(tree);
};

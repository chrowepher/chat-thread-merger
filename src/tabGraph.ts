import type { BrowserConversation, ConversationMessage } from './types.js';

export interface TabFeatureSet {
  tabId: string;
  conversationId: string;
  title: string;
  url: string;
  messageCount: number;
  topicSignature: string;
  firstUserPrompt?: string;
  latestUserPrompt?: string;
  latestAssistantReply?: string;
  lastTimestamp?: string;
}

export interface TabGraphNode {
  id: string;
  label: string;
  features: TabFeatureSet;
}

export interface TabGraphEdge {
  from: string;
  to: string;
  relation: string;
}

export interface TabCluster {
  id: string;
  signature: string;
  tabIds: string[];
  summary: string;
}

export interface TabGraph {
  nodes: TabGraphNode[];
  edges: TabGraphEdge[];
  clusters: TabCluster[];
}

const sanitizeWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

const pickMessageSnippet = (
  message?: ConversationMessage,
  maxWords = 12,
): string | undefined => {
  if (!message?.content) {
    return undefined;
  }

  const words = sanitizeWhitespace(message.content).split(' ');
  const snippet = words.slice(0, maxWords).join(' ');
  return words.length > maxWords ? `${snippet}…` : snippet;
};

const computeConversationId = (conversation: BrowserConversation): string => {
  const match = conversation.url.match(/\/c\/([\w-]+)/);
  if (match?.[1]) {
    return match[1];
  }
  return conversation.tabId;
};

const deriveTopicSignature = (conversation: BrowserConversation): string => {
  const firstUser = conversation.messages.find((message) => message.role === 'user');
  if (firstUser?.content) {
    return pickMessageSnippet(firstUser, 10)?.toLowerCase() ?? conversation.title;
  }
  if (conversation.title) {
    return sanitizeWhitespace(conversation.title).toLowerCase();
  }
  return 'untitled';
};

const findLatestTimestamp = (conversation: BrowserConversation): string | undefined => {
  const timestamps = conversation.messages
    .map((message) => message.timestamp)
    .filter((timestamp): timestamp is string => Boolean(timestamp));

  if (!timestamps.length) {
    return undefined;
  }

  return timestamps.reduce((latest, current) =>
    new Date(current).getTime() > new Date(latest).getTime() ? current : latest,
  );
};

const buildTabFeatureSet = (conversation: BrowserConversation): TabFeatureSet => {
  const conversationId = computeConversationId(conversation);
  const firstUser = conversation.messages.find((message) => message.role === 'user');
  const latestUser = [...conversation.messages]
    .reverse()
    .find((message) => message.role === 'user');
  const latestAssistant = [...conversation.messages]
    .reverse()
    .find((message) => message.role === 'assistant');

  return {
    tabId: conversation.tabId,
    conversationId,
    title: conversation.title,
    url: conversation.url,
    messageCount: conversation.messages.length,
    topicSignature: deriveTopicSignature(conversation),
    firstUserPrompt: pickMessageSnippet(firstUser),
    latestUserPrompt: pickMessageSnippet(latestUser),
    latestAssistantReply: pickMessageSnippet(latestAssistant),
    lastTimestamp: findLatestTimestamp(conversation),
  };
};

export const buildTabGraph = (conversations: BrowserConversation[]): TabGraph => {
  const nodes: TabGraphNode[] = conversations.map((conversation) => {
    const features = buildTabFeatureSet(conversation);
    return {
      id: features.conversationId,
      label: conversation.title || features.topicSignature,
      features,
    };
  });

  const signatureMap = new Map<string, TabCluster>();

  nodes.forEach((node) => {
    const signature = node.features.topicSignature || 'untitled';
    const existing = signatureMap.get(signature);
    if (existing) {
      existing.tabIds.push(node.id);
    } else {
      signatureMap.set(signature, {
        id: `cluster-${signatureMap.size + 1}`,
        signature,
        tabIds: [node.id],
        summary:
          node.features.firstUserPrompt ||
          node.features.latestUserPrompt ||
          node.label ||
          'Untitled conversation',
      });
    }
  });

  const edges: TabGraphEdge[] = [];
  signatureMap.forEach((cluster) => {
    const [first, ...rest] = cluster.tabIds;
    rest.forEach((tabId) => {
      edges.push({
        from: first,
        to: tabId,
        relation: `related by topic: ${cluster.signature}`,
      });
    });
  });

  return {
    nodes,
    edges,
    clusters: Array.from(signatureMap.values()),
  };
};

export const renderTabTree = (graph: TabGraph): string => {
  const nodeLookup = new Map(graph.nodes.map((node) => [node.id, node]));
  const lines: string[] = [];

  graph.clusters
    .sort((a, b) => a.signature.localeCompare(b.signature))
    .forEach((cluster) => {
      lines.push(`- ${cluster.signature} (${cluster.tabIds.length} tab${
        cluster.tabIds.length === 1 ? '' : 's'
      })`);

      cluster.tabIds.forEach((tabId) => {
        const node = nodeLookup.get(tabId);
        if (!node) {
          return;
        }
        const { features } = node;
        const lastTouch = features.lastTimestamp ? ` — updated ${features.lastTimestamp}` : '';
        const latestPrompt =
          features.latestUserPrompt || features.firstUserPrompt || 'No user prompts detected';
        const assistantReply =
          features.latestAssistantReply ? ` ↳ last reply: "${features.latestAssistantReply}"` : '';
        lines.push(
          `  • ${node.label} [${features.messageCount} msgs] — ${latestPrompt}${assistantReply}${lastTouch} (${features.url})`,
        );
      });
      lines.push('');
    });

  if (!lines.length) {
    return 'No conversations available to map.';
  }

  return lines.join('\n');
};

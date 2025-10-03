import React, { useState, useRef, useEffect } from 'react';
import {
  IonPage,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonFooter,
  IonItem,
  IonTextarea,
  IonButton,
  IonIcon,
  IonList,
  IonSpinner,
  IonButtons,
  IonBackButton,
  IonChip,
  IonLabel,
  IonAlert,
} from '@ionic/react';
import { sendOutline, sparklesOutline, personOutline } from 'ionicons/icons';
import { useHistory } from 'react-router-dom';
import { sseService, SSEMessage } from '@/services/SSEService';
import { featureGates } from '@/utils/featureGates';
import { User } from '@my-eb-app/shared/types/budget-tracker';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { stripeService } from '@/features/subscription/services/StripeService';
import { FEATURE_IDS } from '@my-eb-app/shared';
import './AIChatPage.scss';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  isStreaming?: boolean;
}

const AIChatPage: React.FC = () => {
  const history = useHistory();
  const { budgetTrackerService } = useApp();
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);
  const contentRef = useRef<HTMLIonContentElement>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: '1',
      role: 'assistant',
      content:
        "Hello! I'm your AI budget assistant. I can help you analyze your spending, create budgets, and provide personalized financial insights. What would you like to know?",
      timestamp: new Date(),
    },
  ]);
  const [inputMessage, setInputMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [showUpgradeAlert, setShowUpgradeAlert] = useState(false);
  const [currentStreamingId, setCurrentStreamingId] = useState<string | null>(
    null,
  );

  // Check premium access
  useEffect(() => {
    featureGates.setUser(user);
    if (!featureGates.hasAccess(FEATURE_IDS.AI_AUTOMATION)) {
      setShowUpgradeAlert(true);
    }
  }, [user]);

  // Auto-scroll to bottom when messages change
  useEffect(() => {
    setTimeout(() => {
      contentRef.current?.scrollToBottom(300);
    }, 100);
  }, [messages]);

  const handleSendMessage = async () => {
    if (!inputMessage.trim() || isLoading) return;

    if (!featureGates.hasAccess(FEATURE_IDS.AI_AUTOMATION)) {
      setShowUpgradeAlert(true);
      return;
    }

    const userMessage: ChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: inputMessage,
      timestamp: new Date(),
    };

    const assistantMessageId = (Date.now() + 1).toString();
    const assistantMessage: ChatMessage = {
      id: assistantMessageId,
      role: 'assistant',
      content: '',
      timestamp: new Date(),
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMessage, assistantMessage]);
    setInputMessage('');
    setIsLoading(true);
    setCurrentStreamingId(assistantMessageId);

    try {
      const preferences = user?.aiPreferences || {
        provider: 'gemini' as const,
        reasoningLevel: 'low' as const,
      };

      await sseService.startStream({
        message: inputMessage,
        provider: preferences.provider,
        reasoningLevel: preferences.reasoningLevel,
        sessionId,
        onMessage: (message: SSEMessage) => {
          if (message.type === 'content' && message.content) {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === assistantMessageId
                  ? { ...msg, content: msg.content + message.content }
                  : msg,
              ),
            );
          } else if (message.type === 'done') {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === assistantMessageId
                  ? { ...msg, isStreaming: false }
                  : msg,
              ),
            );
            setCurrentStreamingId(null);
          } else if (message.type === 'error') {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === assistantMessageId
                  ? {
                      ...msg,
                      content:
                        'Sorry, I encountered an error. Please try again.',
                      isStreaming: false,
                    }
                  : msg,
              ),
            );
            setCurrentStreamingId(null);
          }
        },
        onError: (error) => {
          console.error('Stream error:', error);
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMessageId
                ? {
                    ...msg,
                    content:
                      "Sorry, I couldn't connect to the AI service. Please try again later.",
                    isStreaming: false,
                  }
                : msg,
            ),
          );
          setCurrentStreamingId(null);
        },
        onComplete: () => {
          setIsLoading(false);
        },
      });
    } catch (error) {
      console.error('Error sending message:', error);
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === assistantMessageId
            ? {
                ...msg,
                content: 'Sorry, something went wrong. Please try again.',
                isStreaming: false,
              }
            : msg,
        ),
      );
      setIsLoading(false);
      setCurrentStreamingId(null);
    }
  };

  const suggestedPrompts = [
    'How can I reduce my monthly expenses?',
    'Analyze my spending patterns',
    'Create a budget for saving $500/month',
    'What are my biggest expense categories?',
  ];

  const handleSuggestedPrompt = (prompt: string) => {
    setInputMessage(prompt);
  };

  return (
    <IonPage className="ai-chat-page">
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/tabs/more" />
          </IonButtons>
          <IonTitle>
            <IonIcon icon={sparklesOutline} /> AI Assistant
          </IonTitle>
        </IonToolbar>
      </IonHeader>

      <IonContent ref={contentRef} className="chat-content">
        <IonList className="chat-messages">
          {messages.map((message) => (
            <div key={message.id} className={`message-wrapper ${message.role}`}>
              <div className="message-bubble">
                <div className="message-header">
                  <IonIcon
                    icon={
                      message.role === 'user' ? personOutline : sparklesOutline
                    }
                  />
                  <span className="message-role">
                    {message.role === 'user' ? 'You' : 'AI Assistant'}
                  </span>
                </div>
                <div className="message-content">
                  {message.content}
                  {message.isStreaming && (
                    <span className="typing-indicator">
                      <span></span>
                      <span></span>
                      <span></span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </IonList>

        {messages.length === 1 && (
          <div className="suggested-prompts">
            <p>Try asking:</p>
            {suggestedPrompts.map((prompt, index) => (
              <IonChip
                key={index}
                onClick={() => handleSuggestedPrompt(prompt)}
                outline
              >
                <IonLabel>{prompt}</IonLabel>
              </IonChip>
            ))}
          </div>
        )}
      </IonContent>

      <IonFooter className="chat-footer">
        <div className="input-container">
          <IonItem lines="none" className="message-input">
            <IonTextarea
              value={inputMessage}
              onIonChange={(e) => setInputMessage(e.detail.value!)}
              placeholder="Ask me about your budget..."
              rows={2}
              autoGrow
              disabled={isLoading}
              onKeyPress={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendMessage();
                }
              }}
            />
          </IonItem>
          <IonButton
            onClick={handleSendMessage}
            disabled={!inputMessage.trim() || isLoading}
            className="send-button"
          >
            {isLoading ? (
              <IonSpinner name="crescent" />
            ) : (
              <IonIcon icon={sendOutline} />
            )}
          </IonButton>
        </div>
      </IonFooter>

      <IonAlert
        isOpen={showUpgradeAlert}
        onDidDismiss={() => {
          setShowUpgradeAlert(false);
        }}
        header="Premium Feature"
        message="AI Assistant is available to premium subscribers. Upgrade to get personalized budget insights and recommendations."
        buttons={[
          {
            text: 'Cancel',
            role: 'cancel',
            handler: () => {
              history.goBack();
            },
          },
          {
            text: 'Upgrade - $9.99/month',
            handler: async () => {
              const priceId = import.meta.env.VITE_STRIPE_PRICE_ID;
              if (priceId) {
                await stripeService.redirectToCheckout(priceId);
              }
            },
          },
        ]}
      />
    </IonPage>
  );
};

export default AIChatPage;

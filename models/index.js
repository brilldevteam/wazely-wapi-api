import mongoose from 'mongoose';
import { fileURLToPath } from 'url';
import path from 'path';
import config from '../config/config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const env = process.env.NODE_ENV || 'development';
const envConfig = config[env];

const connectDB = async () => {
  try {
    const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI || envConfig.mongoUri;
    await mongoose.connect(mongoUri);
    console.log('MongoDB connected successfully');
  } catch (error) {
    console.error('MongoDB connection error:', error);
    process.exit(1);
  }
};

import User from './user.model.js';
import OTPLog from './otp-log.model.js';
import Session from './session.model.js';
import Setting from './setting.model.js';
import Faq from './faq.model.js';
import ContactInquiry from './contact-inquiries.model.js';
import Testimonial from './testimonial.model.js';
import Message from './message.model.js';
import ContactTag from './contact-tag.model.js';
import ChatNote from './chat-note.model.js';
import Plan from './plan.model.js';
import Subscription from './subscription.model.js';
import { PaymentHistory } from './payment-history.model.js';
import AIModel from './ai-model.model.js';
import WhatsappConnection from './whatsapp-connections.model.js';
import WhatsappWaba from './whatsapp-waba.model.js';
import Team from './team.model.js';
import AgentShift from './agent-shift.model.js';
import Permission from './permission.model.js';
import TeamPermission from './teamPer.model.js';
import WhatsappPhoneNumber from './whatsapp-phone-number.model.js';
import AgentTask from './agent-task.model.js';
import AutomationFlow from './automation-flow.model.js';
import AutomationExecution from './automation-execution.model.js';
import TelegramConnection from './telegram-connection.model.js';
import FacebookConnection from './facebook-connection.model.js';
import InstagramConnection from './instagram-connection.model.js';
import TwitterConnection from './twitter-connection.model.js'; // DISABLED: Twitter not working (kept as stub)

import ChatAssignment from './chat-assignment.model.js';
import ChatTransfer from './chat-transfer.model.js';
import AgentAssignmentEvent from './agent-assignment-event.model.js';
import AssignmentQueue from './assignment-queue.model.js';
import Template from './template.model.js';
import Webhook from './webhook.model.js';
import Contact from './contact.model.js';
import CustomField from './custom-field.model.js';
import Tag from './tag.model.js';
import Attachment from './attachment.model.js';
import Campaign from './campaign.model.js';
import UserSetting from './user-setting.model.js';
import EcommerceCatalog from './ecommerce-catalog.model.js';
import EcommerceProduct from './ecommerce-product.model.js';
import EcommerceOrder from './ecommerce-order.model.js';
import EcommerceOrderStatusTemplate from './ecommerce-order-status-template.model.js';
import LandingPage from './landing-page.model.js';
import AuthPageSetup from './authPageSetup.model.js';
import ApiKey from './api-key.model.js';
import Widget from './widget.model.js';
import ShortLink from './short-link.model.js';
import ImportJob from './import-job.model.js';
import ReplyMaterial from './reply-material.model.js';
import WorkingHours from './working-hours.model.js';
import Workspace from './workspace.model.js';
import Sequence from './sequence.model.js';
import SequenceStep from './sequence-step.model.js';
import WabaConfiguration from './waba-configuration.model.js';
import Submission from './submission.model.js';
import Chatbot from './chatbot.model.js';
import MessageBot from './message-bot.model.js';
import WhatsappCallAgent from './whatsapp-call-agent.model.js';
import WhatsappCallSetting from './whatsapp-call-settings.model.js';
import WhatsappCallLog from './whatsapp-call-log.model.js';
import Tax from './tax.model.js';
import GoogleAccount from './google-account.model.js';
import GoogleCalendar from './google-calendar.model.js';
import GoogleSheet from './google-sheet.model.js';
import GoogleForm from './google-form.model.js';
import QuickReply from './quick-reply.model.js';
import QuickReplyFavorite from './quick-reply-favorite.model.js';
import KanbanFunnel from './kanban-funnel.model.js';
import KanbanItem from './kanban-item.model.js';
import Segment from './segment.model.js';
import Guide from './guide.model.js';
import SocialAutomation from './social-automation.model.js';
import SocialMediaPost from './social-media-post.model.js';
import SocialMediaConnection from './social-media-connection.model.js';
import ProcessedSocialComment from './processed-social-comment.model.js';

import Form from './formBuilder.model.js';
import AppointmentConfig from './appointment-config.model.js';
import AppointmentBooking from './appointment-booking.model.js';
import PaymentGatewayConfig from './payment-gateway-config.model.js';
import PaymentTransaction from './payment-transaction.model.js';
import FacebookPage from './facebook-page.model.js';
import FacebookAdCampaign from './facebook-ad-campaign.model.js';
import FacebookAdSet from './facebook-ad-set.model.js';
import FacebookAd from './facebook-ad.model.js';
import FacebookAdAccount from './facebook-ad-account.model.js';
import FacebookLeadForm from './facebook-lead-form.model.js';
import FacebookLead from './facebook-lead.model.js';


import AiPromptLog from './aiPromptLogs.model.js';
import Currency from './currency.model.js';
import Language from './language.model.js';
import Page from './pages.model.js';
import Role from './role.model.js';
import RolePermission from './rolePer.model.js';
import CookieConsentLog from './cookie-consent-log.model.js';
import ShopifyConfiguration from './shopify-configuration.model.js';
import PlanSnippet from './plan-snippet.model.js';

const db = {
  User,
  OTPLog,
  Session,
  Setting,
  CookieConsentLog,
  Faq,
  ContactInquiry,
  Testimonial,
  Message,
  ContactTag,
  ChatNote,
  WhatsappConnection,
  WhatsappWaba,
  Team,
  AgentShift,
  Permission,
  TeamPermission,
  WhatsappPhoneNumber,
  Plan,
  Subscription,
  PaymentHistory,
  AIModel,
  AgentTask,
  AutomationFlow,
  AutomationExecution,
  TelegramConnection,
  FacebookConnection,
  InstagramConnection,
  TwitterConnection,

  ChatAssignment,
  ChatTransfer,
  AgentAssignmentEvent,
  AssignmentQueue,
  Template,
  Webhook,
  Contact,
  CustomField,
  Tag,
  Attachment,
  Campaign,
  UserSetting,
  EcommerceCatalog,
  EcommerceProduct,
  EcommerceOrder,
  EcommerceOrderStatusTemplate,
  LandingPage,
  AuthPageSetup,
  ApiKey,
  Widget,
  ShortLink,
  ImportJob,
  ReplyMaterial,
  WorkingHours,
  Workspace,
  Sequence,
  SequenceStep,
  WabaConfiguration,
  Chatbot,
  MessageBot,
  WhatsappCallAgent,
  WhatsappCallSetting,
  WhatsappCallLog,
  AiPromptLog,
  Currency,
  Language,
  Page,
  Role,
  RolePermission,
  Tax,
  Submission,
  GoogleAccount,
  GoogleCalendar,
  GoogleSheet,
  GoogleForm,
  Form,
  AppointmentConfig,
  AppointmentBooking,
  QuickReply,
  QuickReplyFavorite,
  KanbanFunnel,
  KanbanItem,
  Segment,

  PaymentGatewayConfig,
  PaymentTransaction,
  FacebookPage,
  FacebookAdCampaign,
  FacebookAdSet,
  FacebookAd,
  FacebookAdAccount,
  FacebookLeadForm,
  FacebookLead,
  mongoose,
  Guide,
  SocialAutomation,
  SocialMediaPost,
  SocialMediaConnection,
  ProcessedSocialComment,
  ShopifyConfiguration,
  PlanSnippet,


  connectDB
};

export default db;
export {
  User, OTPLog, Session, Setting, Faq, ContactInquiry, Testimonial, Message, ContactTag, ChatNote, WhatsappConnection,
  WhatsappWaba,
  Team,
  AgentShift,
  Permission,
  TeamPermission,
  AiPromptLog,
  Currency,
  Language,
  Page,
  Role,
  RolePermission,
  WhatsappPhoneNumber,
  Chatbot,
  MessageBot,
  WhatsappCallAgent,
  WhatsappCallSetting,
  WhatsappCallLog,
  Form,
  Submission,
  AppointmentConfig,
  AppointmentBooking,
  PaymentGatewayConfig,
  PaymentTransaction,
  FacebookPage,
  FacebookAdCampaign,
  FacebookAdSet,
  FacebookAd,
  FacebookAdAccount,
  FacebookLeadForm,
  FacebookLead,
  Segment,
  Plan, Template, Webhook, Subscription, PaymentHistory, AIModel, AgentTask, AutomationFlow, AutomationExecution, TelegramConnection, FacebookConnection, InstagramConnection, TwitterConnection, ChatAssignment, ChatTransfer, AgentAssignmentEvent, AssignmentQueue, Contact, CustomField, Tag, Attachment, Campaign, UserSetting, EcommerceCatalog, EcommerceProduct, EcommerceOrder, EcommerceOrderStatusTemplate, LandingPage, AuthPageSetup, ApiKey, Widget, ShortLink, ImportJob, ReplyMaterial, WorkingHours, Workspace, Sequence, SequenceStep, WabaConfiguration, Tax, GoogleAccount, GoogleCalendar, GoogleSheet, GoogleForm, QuickReply, QuickReplyFavorite, KanbanFunnel, KanbanItem, Guide, SocialAutomation, SocialMediaPost, SocialMediaConnection, ProcessedSocialComment, CookieConsentLog, ShopifyConfiguration, PlanSnippet, connectDB
};

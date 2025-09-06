import React, { useMemo, useCallback, useRef, useImperativeHandle, forwardRef } from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import listPlugin from '@fullcalendar/list';
import interactionPlugin from '@fullcalendar/interaction';
import type { EventClickArg, EventContentArg, DatesSetArg } from '@fullcalendar/core';
import { GridItemEvent, ItemEvent, ItemEventStatus } from '@/features/budget-tracker/types';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { DateUtils } from '@/core/utils/DateUtils';
import { Timestamp } from 'firebase/firestore';
import { IonIcon } from '@ionic/react';
import { checkmark } from 'ionicons/icons';

interface PlannerCalendarProps {
  events: GridItemEvent[];
  selectedItemEvent?: ItemEvent;
  onSelect: (event: ItemEvent | null) => void;
  onDoubleClick: () => void;
  currency: string;
}

export interface PlannerCalendarRef {
  gotoDate: (date: Date) => void;
}

interface CalendarEvent {
  id: string;
  title: string;
  start: Date;
  allDay: boolean;
  color: string;
  borderColor: string;
  textColor: string;
  extendedProps: {
    originalEvent: ItemEvent;
    amount: number;
    isIncome: boolean;
    isPaid: boolean;
    categoryName?: string;
    accountName?: string;
  };
}

const PlannerCalendar = forwardRef<PlannerCalendarRef, PlannerCalendarProps>(({
  events,
  selectedItemEvent,
  onSelect,
  onDoubleClick,
  currency,
}, ref) => {
  const calendarRef = useRef<FullCalendar>(null);
  
  // Expose methods to parent component
  useImperativeHandle(ref, () => ({
    gotoDate: (date: Date) => {
      if (calendarRef.current) {
        const calendarApi = calendarRef.current.getApi();
        calendarApi.gotoDate(date);
      }
    }
  }), []);
  // Convert GridItemEvents to FullCalendar events
  const calendarEvents = useMemo((): CalendarEvent[] => {
    const filteredEvents = events.filter((event): event is ItemEvent => {
      // Check if it's a header event (ItemEventHeader has header: true)
      if ('header' in event && event.header === true) {
        return false;
      }
      // It's an ItemEvent, but ItemEvent also has header: false
      return !event.header;
    });
    
    const calEvents = filteredEvents.map((itemEvent) => {
        // Check if this is income based on category type
        const isIncome = itemEvent.item?.category?.typ === 'I';
        const amount = Math.abs(itemEvent.amt);
        
        // Color scheme: green for income, blue for expenses
        const color = isIncome ? '#10b981' : '#3b82f6';
        const borderColor = itemEvent.id === selectedItemEvent?.id ? '#fbbf24' : color;
        
        // Convert Timestamp to Date - handle different possible formats
        let eventDate: Date;
        const payOn = itemEvent.payOn;
        
        if (payOn && typeof payOn === 'object') {
          if ('toDate' in payOn && typeof (payOn as any).toDate === 'function') {
            // Firebase Timestamp object
            eventDate = (payOn as any).toDate();
          } else if ('seconds' in payOn) {
            // Plain object with seconds/nanoseconds (serialized Timestamp)
            eventDate = new Date((payOn as any).seconds * 1000);
          } else if ((payOn as any) instanceof Date) {
            eventDate = payOn as any;
          } else {
            console.warn('Unknown date format for event:', itemEvent.id, payOn);
            eventDate = new Date();
          }
        } else {
          console.warn('Could not parse date for event:', itemEvent.id, payOn);
          eventDate = new Date();
        }
        
        const event = {
          id: itemEvent.id,
          title: `${NumberUtils.formatCurrency(itemEvent.amt, currency)} - ${itemEvent.displayName}`,
          start: eventDate,
          allDay: true,  // Treat as all-day events since we don't have specific times
          color: color,
          borderColor: borderColor,
          textColor: '#ffffff',
          extendedProps: {
            originalEvent: itemEvent,
            amount: amount,
            isIncome: isIncome,
            isPaid: itemEvent.sts === ItemEventStatus.Paid,
            categoryName: itemEvent.item?.category?.nm,
            accountName: itemEvent.item?.account?.nm,
          },
        };
        
        return event;
      });
    
    return calEvents;
  }, [events, currency, selectedItemEvent]);

  // Handle event click (selection)
  const handleEventClick = useCallback((clickInfo: EventClickArg) => {
    const originalEvent = clickInfo.event.extendedProps.originalEvent as ItemEvent;
    onSelect(originalEvent);
    
    // Check if this is a double-click
    const lastClick = (window as any).__lastCalendarClick;
    const now = Date.now();
    
    if (lastClick && lastClick.id === originalEvent.id && (now - lastClick.time) < 500) {
      onDoubleClick();
      delete (window as any).__lastCalendarClick;
    } else {
      (window as any).__lastCalendarClick = { id: originalEvent.id, time: now };
    }
  }, [onSelect, onDoubleClick]);

  // Custom event rendering
  const renderEventContent = (eventInfo: EventContentArg) => {
    const { isIncome, amount, originalEvent, isPaid } = eventInfo.event.extendedProps;
    const formattedAmount = NumberUtils.formatCurrency(amount, currency);
    
    return (
      <div className="fc-event-content" style={{ 
        position: 'relative', 
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        width: '100%'
      }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="fc-event-amount">
            {isIncome ? '+' : ''}{formattedAmount}
          </div>
          <div className="fc-event-title">
            {originalEvent.displayName}
          </div>
        </div>
        {isPaid && (
          <IonIcon 
            icon={checkmark} 
            style={{ 
              flexShrink: 0,
              marginLeft: '4px',
              fontSize: '14px',
              color: '#ffffff'
            }} 
          />
        )}
      </div>
    );
  };

  // Handle date navigation
  const handleDatesSet = (dateInfo: DatesSetArg) => {
    // Could be used to store view preferences
    console.log('Calendar view changed:', dateInfo.view.type, dateInfo.start, dateInfo.end);
  };

  return (
    <div className="planner-calendar">
      <FullCalendar
        ref={calendarRef}
        plugins={[dayGridPlugin, listPlugin, interactionPlugin]}
        initialView="dayGridMonth"
        headerToolbar={{
          left: 'prev,next today',
          center: 'title',
          right: 'dayGridMonth,dayGridWeek,dayGridDay,listMonth'
        }}
        events={calendarEvents}
        eventClick={handleEventClick}
        eventContent={renderEventContent}
        datesSet={handleDatesSet}
        height="100%"
        dayMaxEvents={3}
        moreLinkClick="popover"
        moreLinkClassNames="fc-more-link-custom"
        moreLinkContent={(args) => `+${args.num} more`}
        moreLinkHint={(eventCnt) => `Show ${eventCnt} more event${eventCnt === 1 ? '' : 's'}`}
        eventDisplay="block"
        displayEventTime={false}
        displayEventEnd={false}
        weekends={true}
        firstDay={0}
        nowIndicator={true}
        dayHeaderFormat={{ weekday: 'short', day: 'numeric' }}
        dayPopoverFormat={{ month: 'long', day: 'numeric', year: 'numeric' }}
        views={{
          dayGridMonth: {
            dayMaxEvents: 3,
            moreLinkClick: 'popover'
          },
          dayGridWeek: {
            dayMaxEvents: 5,
            moreLinkClick: 'popover'
          },
          dayGridDay: {
            dayMaxEvents: false
          },
          listMonth: {
            listDayFormat: { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' },
            listDaySideFormat: false,
            noEventsContent: 'No events for this month'
          }
        }}
      />
    </div>
  );
});

PlannerCalendar.displayName = 'PlannerCalendar';

export default PlannerCalendar;
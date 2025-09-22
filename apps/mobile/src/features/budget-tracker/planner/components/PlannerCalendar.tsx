import React, {
  useMemo,
  useCallback,
  useRef,
  useImperativeHandle,
  forwardRef,
} from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import listPlugin from '@fullcalendar/list';
import interactionPlugin from '@fullcalendar/interaction';
import type {
  EventClickArg,
  EventContentArg,
  DatesSetArg,
  EventDropArg,
} from '@fullcalendar/core';
import {
  GridItemEvent,
  ItemEvent,
  ItemEventStatus,
} from '@/features/budget-tracker/types';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { Timestamp } from 'firebase/firestore';
import { IonIcon, IonBadge } from '@ionic/react';
import { checkmark } from 'ionicons/icons';
import { parseItemName } from '@/utils/itemNameUtils';
import { DateUtils } from '@/core/utils/DateUtils';

interface PlannerCalendarProps {
  events: GridItemEvent[];
  selectedItemEvent?: ItemEvent;
  onSelect: (event: ItemEvent | null) => void;
  onDoubleClick: () => void;
  onReorder?: (eventId: string, targetDate: Date) => void;
  currency: string;
  onTitleChange?: (title: string) => void;
  hideTitle?: boolean;
}

export interface PlannerCalendarRef {
  gotoDate: (date: Date) => void;
  next: () => void;
  prev: () => void;
  today: () => void;
  changeView: (viewName: string) => void;
  getCurrentView: () => string;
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
    originalIndex: number;
    amount: number;
    isIncome: boolean;
    isPaid: boolean;
    categoryName?: string;
    accountName?: string;
  };
}

const PlannerCalendar = forwardRef<PlannerCalendarRef, PlannerCalendarProps>(
  (
    {
      events,
      selectedItemEvent,
      onSelect,
      onDoubleClick,
      onReorder,
      currency,
      onTitleChange,
      hideTitle = false,
    },
    ref,
  ) => {
    const calendarRef = useRef<FullCalendar>(null);
    const draggedEventRef = useRef<ItemEvent | null>(null);

    // Set initial title when calendar mounts or view changes
    React.useEffect(() => {
      if (onTitleChange && calendarRef.current) {
        // Small delay to ensure calendar is fully rendered
        setTimeout(() => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            const title = calendarApi.view.title;
            console.log('PlannerCalendar - Initial title:', title);
            if (title) {
              onTitleChange(title);
            }
          }
        }, 100);
      }
    }, [onTitleChange]);

    // Expose methods to parent component
    useImperativeHandle(
      ref,
      () => ({
        gotoDate: (date: Date) => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            calendarApi.gotoDate(date);
          }
        },
        next: () => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            calendarApi.next();
            // Update title after navigation
            if (onTitleChange) {
              const title = calendarApi.view.title;
              onTitleChange(title);
            }
          }
        },
        prev: () => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            calendarApi.prev();
            // Update title after navigation
            if (onTitleChange) {
              const title = calendarApi.view.title;
              onTitleChange(title);
            }
          }
        },
        today: () => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            calendarApi.today();
            // Update title after navigation
            if (onTitleChange) {
              const title = calendarApi.view.title;
              onTitleChange(title);
            }
          }
        },
        changeView: (viewName: string) => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            calendarApi.changeView(viewName);
            // Update title after view change
            setTimeout(() => {
              if (calendarRef.current && onTitleChange) {
                const title = calendarRef.current.getApi().view.title;
                onTitleChange(title);
              }
            }, 50);
          }
        },
        getCurrentView: () => {
          if (calendarRef.current) {
            const calendarApi = calendarRef.current.getApi();
            return calendarApi.view.type;
          }
          return 'dayGridMonth';
        },
      }),
      [onTitleChange],
    );
    // Convert GridItemEvents to FullCalendar events
    const calendarEvents = useMemo((): CalendarEvent[] => {
      // Keep track of the original index in the events array
      const calEvents: CalendarEvent[] = [];

      events.forEach((event, originalIndex) => {
        // Skip header events
        if ('header' in event && event.header === true) {
          return;
        }

        const itemEvent = event as ItemEvent;
        // Check if this is income based on category type
        const isIncome = itemEvent.item?.category?.typ === 'I';
        const amount = Math.abs(itemEvent.amt);

        // Use category colors if available, otherwise fallback to default colors
        const categoryBg = itemEvent.item?.category?.bg;
        const categoryClr = itemEvent.item?.category?.clr;

        // Fallback colors: green for income, blue for expenses
        const defaultBg = isIncome ? '#10b981' : '#3b82f6';
        const defaultClr = '#ffffff';

        const color = categoryBg || defaultBg;
        const textColor = categoryClr || defaultClr;
        const borderColor =
          itemEvent.id === selectedItemEvent?.id ? '#fbbf24' : color;

        // Convert Timestamp to Date - handle different possible formats
        let eventDate: Date;
        const payOn = itemEvent.payOn;

        if (payOn && typeof payOn === 'object') {
          if (payOn instanceof Timestamp) {
            // Firebase Timestamp object
            eventDate = payOn.toDate();
          } else if (
            'toDate' in payOn &&
            typeof (payOn as Timestamp).toDate === 'function'
          ) {
            // Timestamp-like object with toDate method
            eventDate = (payOn as Timestamp).toDate();
          } else if ('seconds' in payOn && 'nanoseconds' in payOn) {
            // Plain object with seconds/nanoseconds (serialized Timestamp)
            const serialized = payOn as {
              seconds: number;
              nanoseconds: number;
            };
            eventDate = DateUtils.toDateAtNoonUTC(
              new Date(serialized.seconds * 1000),
            );
          } else {
            console.warn('Unknown date format for event:', itemEvent.id, payOn);
            eventDate = DateUtils.toDateAtNoonUTC(new Date());
          }
        } else {
          console.warn('Could not parse date for event:', itemEvent.id, payOn);
          eventDate = DateUtils.toDateAtNoonUTC(new Date());
        }

        const calEvent: CalendarEvent = {
          id: itemEvent.id,
          title: `${NumberUtils.formatCurrency(itemEvent.amt, currency)} - ${itemEvent.displayName}`,
          start: eventDate,
          allDay: true, // Treat as all-day events since we don't have specific times
          color: color,
          borderColor: borderColor,
          textColor: textColor,
          extendedProps: {
            originalEvent: itemEvent,
            originalIndex: originalIndex, // Store the index from the events array
            amount: amount,
            isIncome: isIncome,
            isPaid: itemEvent.sts === ItemEventStatus.Paid,
            categoryName: itemEvent.item?.category?.nm,
            accountName: itemEvent.item?.account?.nm,
          },
        };

        calEvents.push(calEvent);
      });

      return calEvents;
    }, [events, currency, selectedItemEvent]);

    // Handle event click (selection)
    const handleEventClick = useCallback(
      (clickInfo: EventClickArg) => {
        const originalEvent = clickInfo.event.extendedProps
          .originalEvent as ItemEvent;
        onSelect(originalEvent);

        // Check if this is a double-click
        const lastClick = (window as any).__lastCalendarClick;
        const now = Date.now();

        if (
          lastClick &&
          lastClick.id === originalEvent.id &&
          now - lastClick.time < 500
        ) {
          onDoubleClick();
          delete (window as any).__lastCalendarClick;
        } else {
          (window as any).__lastCalendarClick = {
            id: originalEvent.id,
            time: now,
          };
        }
      },
      [onSelect, onDoubleClick],
    );

    // Custom event rendering
    const renderEventContent = (eventInfo: EventContentArg) => {
      const { isIncome, amount, originalEvent, isPaid } =
        eventInfo.event.extendedProps;
      const formattedAmount = NumberUtils.formatCurrency(amount, currency);
      const { name, number } = parseItemName(originalEvent.displayName);
      const textColor = eventInfo.event.textColor || '#ffffff';

      return (
        <div
          className="fc-event-content"
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
            color: textColor,
          }}
        >
          <div
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              alignItems: 'flex-start',
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex' }}>
                {/* Green dot for income events */}
                {isIncome && (
                  <div
                    style={{
                      width: '7px',
                      height: '7px',
                      border: '0.5px solid #606060',
                      borderRadius: '50%',
                      backgroundColor: 'var(--ion-color-success)',
                      marginRight: '6px',
                      marginTop: '5px',
                      flexShrink: 0,
                    }}
                  />
                )}
                <div className="fc-event-amount">
                  {isIncome ? '+' : ''}
                  {formattedAmount}
                </div>
              </div>
              <div className="fc-event-title">
                <span>{name}</span>
                {number && (
                  <IonBadge
                    className="planner-badge"
                    style={{
                      marginLeft: '6px',
                      fontSize: '0.75em',
                      padding: '2px 6px',
                      verticalAlign: 'middle',
                    }}
                  >
                    {number}
                  </IonBadge>
                )}
              </div>
            </div>
          </div>
          {isPaid && (
            <IonIcon
              icon={checkmark}
              style={{
                flexShrink: 0,
                marginLeft: '4px',
                fontSize: '14px',
                color: textColor,
              }}
            />
          )}
        </div>
      );
    };

    // Handle date navigation
    const handleDatesSet = useCallback(
      (dateInfo: DatesSetArg) => {
        // Extract and emit the calendar title
        if (onTitleChange && calendarRef.current) {
          const calendarApi = calendarRef.current.getApi();
          const title = calendarApi.view.title;
          console.log('PlannerCalendar - handleDatesSet title:', title);
          onTitleChange(title);
        }
        // Could be used to store view preferences
        console.log(
          'Calendar view changed:',
          dateInfo.view.type,
          dateInfo.start,
          dateInfo.end,
        );
      },
      [onTitleChange],
    );

    // Handle drag start - store the dragged event and fix mirror position
    const handleEventDragStart = useCallback((info: any) => {
      const originalEvent = info.event.extendedProps.originalEvent as ItemEvent;
      draggedEventRef.current = originalEvent;

      // Try to fix the drag mirror position
      // FullCalendar creates a mirror element when dragging
      setTimeout(() => {
        const mirror = document.querySelector(
          '.fc-event-dragging.fc-event-mirror',
        ) as HTMLElement;
        if (mirror) {
          // Store original position style
          const originalTransform = mirror.style.transform;

          // Add mouse move listener to update position
          const handleMouseMove = (e: MouseEvent) => {
            // Center the mirror on the cursor
            mirror.style.left = `${e.clientX}px`;
            mirror.style.top = `${e.clientY}px`;
            mirror.style.transform = 'translate(-50%, -50%)';
            mirror.style.position = 'fixed';
          };

          document.addEventListener('mousemove', handleMouseMove);

          // Store cleanup function for drag stop
          (info as any).cleanupMouseMove = () => {
            document.removeEventListener('mousemove', handleMouseMove);
          };
        }
      }, 0);
    }, []);

    // Handle event drop - reorder the event
    const handleEventDrop = useCallback(
      (info: EventDropArg) => {
        if (!onReorder) {
          console.error('No onReorder handler provided');
          info.revert();
          return;
        }

        // Get the event from the drop info
        const originalEvent = info.event.extendedProps
          .originalEvent as ItemEvent;

        if (!originalEvent) {
          console.error('No original event found in drop info');
          info.revert();
          return;
        }

        const newDate = info.event.start;

        if (!newDate) {
          console.error('No new date found in drop info');
          info.revert();
          return;
        }

        // Get the date in local timezone (what the user sees in the calendar)
        const year = newDate.getFullYear();
        const month = newDate.getMonth();
        const day = newDate.getDate();
        const normalizedDate = DateUtils.toDateAtNoonUTC(
          new Date(year, month, day),
        );

        console.log('Dragging event:', originalEvent.displayName);
        console.log(
          'Target date normalized:',
          normalizedDate.toLocaleDateString(),
        );

        console.log(
          'PlannerCalendar: Calling onReorder with eventId:',
          originalEvent.id,
        );

        try {
          // Call the reorder handler with the target date directly
          // The calendar passes the date, not an index like the grid does
          onReorder(originalEvent.id, normalizedDate);

          // Clear the dragged event reference
          draggedEventRef.current = null;

          console.log('Drop successful');
        } catch (error) {
          console.error('Error during reorder:', error);
          info.revert();
        }
      },
      [onReorder],
    );

    // Handle drag stop - cleanup
    const handleEventDragStop = useCallback((info: any) => {
      draggedEventRef.current = null;

      // Clean up mouse move listener if it exists
      if ((info as any).cleanupMouseMove) {
        (info as any).cleanupMouseMove();
      }
    }, []);

    // Handle more link click - attempt to make popover events draggable
    const handleMoreLinkClick = useCallback((info: any) => {
      console.log('More link clicked:', info);

      // Use default popover behavior but try to enhance it
      // Note: This is where we'd need to hook into the popover to make events draggable
      // Unfortunately, FullCalendar doesn't expose the popover DOM easily

      // For now, use the default popover
      return 'popover';
    }, []);

    return (
      <div className="planner-calendar">
        <FullCalendar
          ref={calendarRef}
          plugins={[dayGridPlugin, listPlugin, interactionPlugin]}
          initialView="dayGridMonth"
          headerToolbar={{
            left: '',
            center: hideTitle ? '' : 'title',
            right: '',
          }}
          events={calendarEvents}
          eventClick={handleEventClick}
          eventContent={renderEventContent}
          datesSet={handleDatesSet}
          editable={true}
          droppable={true}
          eventDragStart={handleEventDragStart}
          eventDrop={handleEventDrop}
          eventDragStop={handleEventDragStop}
          dragRevertDuration={0}
          dragScroll={false}
          fixedMirrorParent={document.body}
          height="100%"
          dayMaxEvents={3}
          moreLinkClick={handleMoreLinkClick}
          moreLinkClassNames="fc-more-link-custom"
          moreLinkContent={(args) => `+${args.num} more`}
          moreLinkHint={(eventCnt) =>
            `Show ${eventCnt} more event${eventCnt === 1 ? '' : 's'}`
          }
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
              moreLinkClick: handleMoreLinkClick,
            },
            dayGridWeek: {
              dayMaxEvents: 5,
              moreLinkClick: handleMoreLinkClick,
            },
            dayGridDay: {
              dayMaxEvents: false,
            },
            listMonth: {
              listDayFormat: {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
                year: 'numeric',
              },
              listDaySideFormat: false,
              noEventsContent: 'No events for this month',
            },
          }}
        />
      </div>
    );
  },
);

PlannerCalendar.displayName = 'PlannerCalendar';

export default PlannerCalendar;

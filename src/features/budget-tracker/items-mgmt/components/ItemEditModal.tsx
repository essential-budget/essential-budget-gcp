import React, { useState, useRef, useEffect } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonToggle,
  IonTextarea,
  IonAccordionGroup,
  IonAccordion,
  IonButtons,
  IonButton,
  IonIcon,
  useIonToast,
  IonText,
} from '@ionic/react';
import { trash, add, alertCircle } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  Item,
  Account,
  Category,
  Schedule,
} from '@/features/budget-tracker/types';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ScheduleForm from '@/features/budget-tracker/items-mgmt/components/ScheduleForm';
import FormError from '@/core/components/FormError';
import './ItemEditModal.scss';

interface FormData {
  id: string;
  bgt: string;
  nm: string;
  des: string;
  act: string;
  cat: string;
  auto: boolean;
  sort: number;
  sch: Schedule[];
}

interface TouchedFields {
  nm: boolean;
  cat: boolean;
  act: boolean;
}

interface ScheduleValidationErrors {
  amount?: string;
  onDate?: string;
  startDate?: string;
  selectedDates?: string;
  selectedDays?: string;
  endDate?: string;
}

const defaultItem: FormData = {
  id: '',
  bgt: '',
  nm: '',
  des: '',
  act: '',
  cat: '',
  auto: false,
  sort: 0,
  sch: [
    {
      amt: 0,
      rep: true,
      weekly: false,
      evy: 1,
    },
  ],
};

interface ItemEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  item?: Item;
  accounts: Account[];
  categories: Category[];
}

const ItemEditModal: React.FC<ItemEditModalProps> = ({
  isOpen,
  onClose,
  item,
  accounts,
  categories,
}) => {
  const { budgetTrackerService } = useApp();
  const [presentToast] = useIonToast();
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formData, setFormData] = useState<FormData>(defaultItem);
  const [touched, setTouched] = useState<TouchedFields>({
    nm: false,
    cat: false,
    act: false,
  });
  const [scheduleValidationErrors, setScheduleValidationErrors] = useState<{
    [key: number]: ScheduleValidationErrors;
  }>({});
  const [hasAttemptedSave, setHasAttemptedSave] = useState(false);
  const contentRef = useRef<HTMLIonContentElement>(null);
  const accordionGroup = useRef<HTMLIonAccordionGroupElement>(null);

  // Reset form when props change
  useEffect(() => {
    if (isOpen) {
      if (item) {
        setIsEditing(true);
        setFormData({
          id: item.id,
          bgt: item.bgt,
          nm: item.nm,
          des: item.des || '',
          act: item.act,
          cat: item.cat,
          auto: item.auto,
          sort: item.sort,
          sch: item.sch || [],
        });
      } else {
        setIsEditing(false);
        setFormData(defaultItem);

        // For new items, expand the first schedule accordion
        setTimeout(() => {
          if (accordionGroup.current) {
            accordionGroup.current.value = 'schedule-0';
          }
        }, 100);
      }
      setTouched({
        nm: false,
        cat: false,
        act: false,
      });
      setScheduleValidationErrors({});
      setHasAttemptedSave(false);
    }
  }, [item, isOpen]);

  const scrollToAccordion = (id: string) => {
    setTimeout(() => {
      const element = document.getElementById(id);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth' });
      }
    }, 100);
  };

  const handleAddSchedule = () => {
    const newSchedule: Schedule = {
      amt: 0,
      rep: true,
      weekly: false,
      evy: 1,
    };

    const newIndex = formData.sch.length;
    setFormData((prev) => ({
      ...prev,
      sch: [...prev.sch, newSchedule],
    }));

    // Open the new accordion after a delay to ensure it's rendered
    setTimeout(() => {
      if (accordionGroup.current) {
        accordionGroup.current.value = `schedule-${newIndex}`;
      }
      scrollToAccordion(`schedule-${newIndex}`);
    }, 50);
  };

  const handleScheduleChange = (index: number, schedule: Schedule) => {
    setFormData((prev) => ({
      ...prev,
      sch: prev.sch.map((s, i) => (i === index ? schedule : s)),
    }));
  };

  const handleScheduleValidationChange = (
    index: number,
    errors: ScheduleValidationErrors,
  ) => {
    setScheduleValidationErrors((prev) => ({
      ...prev,
      [index]: errors,
    }));
  };

  const handleDeleteSchedule = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      sch: prev.sch.filter((_, i) => i !== index),
    }));

    // Remove validation errors and reindex
    setScheduleValidationErrors((prev) => {
      const newErrors: { [key: number]: ScheduleValidationErrors } = {};
      Object.keys(prev).forEach((key) => {
        const keyNum = Number(key);
        if (keyNum < index) {
          newErrors[keyNum] = prev[keyNum];
        } else if (keyNum > index) {
          newErrors[keyNum - 1] = prev[keyNum];
        }
      });
      return newErrors;
    });
  };

  const formatScheduleDescription = (schedule: Schedule): string => {
    if (!schedule.rep) {
      return schedule.on
        ? `Once on ${schedule.on.toDate().toLocaleDateString()}`
        : 'Once';
    }

    let desc = `Every ${schedule.evy} ${schedule.weekly ? 'week(s)' : 'month(s)'} `;
    if (schedule.weekly && schedule.dys?.length) {
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      desc += `on ${schedule.dys.map((d) => days[d - 1]).join(', ')}`;
    } else if (!schedule.weekly && schedule.dts?.length) {
      desc += `on ${schedule.dts.join(', ')}`;
    }

    if (schedule.beg) {
      desc += ` from ${schedule.beg.toDate().toLocaleDateString()}`;
    }

    if (schedule.hasEnd && schedule.end) {
      desc += ` until ${schedule.end.toDate().toLocaleDateString()}`;
    }

    return desc;
  };

  // Check if a schedule has validation errors
  const scheduleHasErrors = (index: number): boolean => {
    const errors = scheduleValidationErrors[index];
    if (!errors) return false;
    return Object.keys(errors).length > 0;
  };

  // Check if all schedules are valid
  const allSchedulesValid = (): boolean => {
    for (let i = 0; i < formData.sch.length; i++) {
      if (scheduleHasErrors(i)) {
        return false;
      }
    }
    return true;
  };

  // Validate the form before saving
  const validateForm = async (): Promise<boolean> => {
    // Mark that we've attempted to save
    setHasAttemptedSave(true);

    // Mark all fields as touched when attempting to save
    setTouched({
      nm: true,
      cat: true,
      act: true,
    });

    // Wait for validation to complete
    await new Promise((resolve) => setTimeout(resolve, 150));

    const basicValidation =
      !!formData.nm.trim() &&
      !!formData.act &&
      !!formData.cat &&
      formData.sch.length > 0;

    return basicValidation && allSchedulesValid();
  };

  // Handle save action
  const handleFormSave = async () => {
    try {
      // Validate the form before saving
      if (!(await validateForm())) {
        return;
      }

      const account = accounts.find((a) => a.id === formData.act);
      const category = categories.find((c) => c.id === formData.cat);

      if (!account || !category) {
        throw new Error('Invalid account or category selected');
      }

      const itemToSave: Item = {
        id: isEditing ? item!.id : '',
        bgt: isEditing ? item!.bgt : '',
        nm: formData.nm.trim(),
        des: formData.des.trim(),
        act: formData.act,
        cat: formData.cat,
        auto: formData.auto,
        sort: isEditing ? item!.sort : 0,
        sch: formData.sch,
        account,
        category,
        clr: category.clr,
        bg: category.bg,
        icn: category.icn,
      };

      await budgetTrackerService.saveItem(itemToSave, true);

      // await presentToast({
      //   message: `Item ${isEditing ? 'updated' : 'created'} successfully`,
      //   color: 'success',
      //   duration: 2000,
      // });

      onClose();
    } catch (error) {
      console.error('Error saving item:', error);
      await presentToast({
        message: `Error ${isEditing ? 'updating' : 'creating'} item: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    }
  };

  const handleSave = async () => {
    try {
      setIsSaving(true);
      await handleFormSave();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      onSave={handleSave}
      title={`${isEditing ? 'Edit' : 'Add'} Item`}
      isSaving={isSaving}
    >
      <IonContent ref={contentRef}>
        {/* Item Details Form */}
        <IonList className="eb-form" inset={true}>
          <IonItem>
            <IonLabel position="stacked">
              Item Name <IonText color="danger">*</IonText>
            </IonLabel>
            <IonInput
              className="no-underline"
              value={formData.nm}
              onIonInput={(e) => {
                setFormData((prev) => ({ ...prev, nm: e.detail.value! }));
                setTouched((prev) => ({ ...prev, nm: true }));
              }}
              onIonBlur={() => setTouched((prev) => ({ ...prev, nm: true }))}
              placeholder="Enter item name"
              maxlength={50}
              counterFormatter={(inputLength, maxLength) =>
                `${inputLength} / ${maxLength}`
              }
              required={true}
              disabled={isSaving}
              autofocus={true}
              autocorrect="off"
              autocapitalize="off"
            />
            <FormError
              message="Required"
              show={touched.nm && !formData.nm.trim()}
            />
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">
              Category <IonText color="danger">*</IonText>
            </IonLabel>
            <IonSelect
              interface="popover"
              value={formData.cat}
              onIonChange={(e) => {
                setFormData((prev) => ({ ...prev, cat: e.detail.value! }));
                setTouched((prev) => ({ ...prev, cat: true }));
              }}
              disabled={isSaving}
              placeholder="Select category"
            >
              {categories.map((category) => (
                <IonSelectOption key={category.id} value={category.id}>
                  {category.nm}
                </IonSelectOption>
              ))}
            </IonSelect>
            <FormError message="Required" show={touched.cat && !formData.cat} />
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">
              Account <IonText color="danger">*</IonText>
            </IonLabel>
            <IonSelect
              interface="popover"
              value={formData.act}
              onIonChange={(e) => {
                setFormData((prev) => ({ ...prev, act: e.detail.value! }));
                setTouched((prev) => ({ ...prev, act: true }));
              }}
              disabled={isSaving}
              placeholder="Select account"
            >
              {accounts.map((account) => (
                <IonSelectOption key={account.id} value={account.id}>
                  {account.nm}
                </IonSelectOption>
              ))}
            </IonSelect>
            <FormError message="Required" show={touched.act && !formData.act} />
          </IonItem>

          <IonItem>
            <IonLabel className="ion-text-wrap">
              Autopay
              <p>
                Check this if payments are made automatically on the due date.
              </p>
            </IonLabel>
            <IonToggle
              checked={formData.auto}
              onIonChange={(e) =>
                setFormData((prev) => ({ ...prev, auto: e.detail.checked! }))
              }
              disabled={isSaving}
            />
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">Notes (optional)</IonLabel>
            <IonTextarea
              value={formData.des}
              onIonInput={(e) =>
                setFormData((prev) => ({ ...prev, des: e.detail.value! }))
              }
              placeholder="Enter notes"
              maxlength={100}
              disabled={isSaving}
              autoGrow={true}
              autocapitalize="off"
            />
          </IonItem>
        </IonList>

        {/* Schedule validation error */}
        {touched.nm &&
          touched.cat &&
          touched.act &&
          formData.sch.length === 0 && (
            <div
              className="ion-padding-horizontal"
              style={{ marginLeft: '16px', marginBottom: '5px' }}
            >
              <FormError
                message="At least one schedule is required"
                show={true}
              />
            </div>
          )}

        {/* Schedules Section */}
        <IonAccordionGroup ref={accordionGroup}>
          {formData.sch.map((schedule, index) => (
            <IonAccordion
              key={`schedule-${index}`}
              value={`schedule-${index}`}
              id={`schedule-${index}`}
            >
              <IonItem slot="header" className="schedule-header">
                {scheduleHasErrors(index) && hasAttemptedSave && (
                  <IonIcon
                    icon={alertCircle}
                    color="danger"
                    slot="start"
                    style={{ marginRight: '8px' }}
                  />
                )}
                <IonLabel>{formatScheduleDescription(schedule)}</IonLabel>
                <IonButtons slot="end">
                  <IonButton onClick={() => handleDeleteSchedule(index)}>
                    <IonIcon icon={trash} slot="icon-only" />
                  </IonButton>
                </IonButtons>
              </IonItem>

              <div slot="content" className="ion-padding">
                <ScheduleForm
                  schedule={schedule}
                  index={index}
                  onChange={(updatedSchedule) =>
                    handleScheduleChange(index, updatedSchedule)
                  }
                  onValidationChange={(errors) =>
                    handleScheduleValidationChange(index, errors)
                  }
                  validateOnMount={hasAttemptedSave}
                />
              </div>
            </IonAccordion>
          ))}
        </IonAccordionGroup>

        <IonItem lines="none" button onClick={handleAddSchedule}>
          <IonIcon icon={add} slot="start" />
          <IonLabel>Add Schedule</IonLabel>
        </IonItem>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ItemEditModal;

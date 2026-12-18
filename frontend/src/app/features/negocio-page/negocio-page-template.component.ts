import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  BrandTheme,
  EntrepreneurProfile,
  PRESET_THEMES,
} from './negocio-page-template.models';

@Component({
  selector: 'app-negocio-page-template',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './negocio-page-template.component.html',
  host: {
    '[class.dark]': 'isDarkMode()',
    '[style.--brand-primary]': 'activeTheme().primary',
    '[style.--brand-secondary]': 'activeTheme().secondary',
    '[style.--brand-accent]': 'activeTheme().accent',
    class: 'block min-h-screen transition-colors duration-300',
  },
})
export class NegocioPageTemplateComponent {
  // Inputs reactivos para personalizar el emprendimiento y la paleta de colores
  profile = input.required<EntrepreneurProfile>();
  theme = input<BrandTheme>(PRESET_THEMES['techSoftware']);

  // Estado interno para el modo oscuro y el formulario de contacto
  isDarkMode = signal<boolean>(false);
  contactForm = signal({
    name: '',
    email: '',
    interest: 'General',
    message: '',
  });
  formSubmitted = signal<boolean>(false);

  // Computed para garantizar valores por defecto si faltan propiedades
  activeTheme = computed(() => this.theme() ?? PRESET_THEMES['techSoftware']);

  toggleDarkMode(): void {
    this.isDarkMode.update((dark) => !dark);
  }

  getWhatsAppLink(customMessage?: string): string {
    const phone = this.profile().whatsappNumber;
    if (!phone) return '#contacto';
    const text = encodeURIComponent(
      customMessage ??
        `Hola ${this.profile().entrepreneurName}, me gustaría recibir más información sobre ${this.profile().businessName}.`
    );
    return `https://wa.me/${phone}?text=${text}`;
  }

  submitContact(): void {
    if (!this.contactForm().name || !this.contactForm().email) return;
    // Aquí puedes conectar tu servicio HTTP, EmailJS o API de notificaciones
    console.log('Formulario enviado:', this.contactForm());
    this.formSubmitted.set(true);
    setTimeout(() => {
      this.formSubmitted.set(false);
      this.contactForm.set({ name: '', email: '', interest: 'General', message: '' });
    }, 4000);
  }
}

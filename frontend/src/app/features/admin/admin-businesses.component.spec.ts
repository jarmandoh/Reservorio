import { TestBed } from '@angular/core/testing';
import { Business } from '../../core/models/business.model';
import { AdminBusinessesComponent } from './admin-businesses.component';

describe('AdminBusinessesComponent action tooltips', () => {
  const business: Business = {
    id: 'business-1',
    name: 'Casa Verde',
    category: 'Café',
    businessType: 'appointment',
    description: '',
    location: 'Bogotá',
    rating: 0,
    reviews: 0,
    tags: [],
    available: 0,
    total: 0,
    routePath: 'casa-verde',
    gradient: '',
    icon: '',
    active: true,
    verified: false,
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [AdminBusinessesComponent],
    });
  });

  it('shows descriptive tooltips on edit, deactivate, and delete actions', async () => {
    const fixture = TestBed.createComponent(AdminBusinessesComponent);
    fixture.componentRef.setInput('adminToken', 'admin-token');
    fixture.componentRef.setInput('businesses', [business]);
    fixture.detectChanges();
    await fixture.whenStable();

    const editButton = fixture.nativeElement.querySelector('[aria-label="Editar Casa Verde"]') as HTMLButtonElement;
    const toggleButton = fixture.nativeElement.querySelector('[aria-label="Desactivar negocio"]') as HTMLButtonElement;
    const deleteButton = fixture.nativeElement.querySelector('[aria-label="Eliminar Casa Verde"]') as HTMLButtonElement;

    expect(editButton.title).toBe('Editar Casa Verde');
    expect(toggleButton.title).toBe('Desactivar negocio');
    expect(deleteButton.title).toBe('Eliminar Casa Verde');
  });

  it('updates the activation tooltip when the business is inactive', async () => {
    const fixture = TestBed.createComponent(AdminBusinessesComponent);
    fixture.componentRef.setInput('adminToken', 'admin-token');
    fixture.componentRef.setInput('businesses', [{ ...business, active: false }]);
    fixture.detectChanges();
    await fixture.whenStable();

    const toggleButton = fixture.nativeElement.querySelector('[aria-label="Activar negocio"]') as HTMLButtonElement;

    expect(toggleButton.title).toBe('Activar negocio');
  });
});

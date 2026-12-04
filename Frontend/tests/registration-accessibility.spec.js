import { test, expect } from "@playwright/test";

test("registration semantics, keyboard selection, validation and API payload", async ({ page }) => {
  let requests = 0;
  await page.route('**/api/auth/register/', async route => {
    requests++;
    expect(route.request().postDataJSON()).toEqual({
      first_name: 'Test',
      last_name: 'Student',
      email: 'student@example.invalid',
      password: 'Example-password-123!',
      confirm_password: 'Example-password-123!',
      role: 'FREELANCER',
    });
    await route.fulfill({status:201,json:{message:'Account created. Please verify your email.'}});
  });
  await page.goto('/register?role=CLIENT');
  await expect(page.getByRole('main')).toHaveCount(1);
  await expect(page.getByRole('heading',{level:1,name:'Create an Account'})).toBeVisible();
  const client=page.getByRole('radio',{name:'Hire (Client)'});
  await expect(client).toBeChecked();
  await client.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('radio',{name:'Work (Freelancer)'})).toBeChecked();
  await page.getByLabel('First Name').fill('Test');
  await page.getByLabel('Last Name').fill('Student');
  await page.getByLabel('Email Address',{exact:true}).fill('student@example.invalid');
  await page.getByLabel('Password',{exact:true}).fill('Example-password-123!');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button',{name:'Show password',exact:true})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Password',{exact:true})).toHaveAttribute('type','text');
  await page.getByRole('button',{name:'Hide password',exact:true}).click();
  await page.getByLabel('Confirm Password',{exact:true}).fill('mismatch');
  await expect(page.getByLabel('Confirm Password',{exact:true})).toHaveAttribute('aria-invalid','true');
  await page.getByRole('button',{name:'Create Account'}).click();
  await expect(page.getByRole('alert')).toContainText('Passwords do not match');
  expect(requests).toBe(0);
  await page.getByLabel('Confirm Password',{exact:true}).fill('Example-password-123!');
  await page.getByRole('button',{name:'Create Account'}).click();
  await expect(page.getByRole('heading',{level:1,name:'Check your inbox!'})).toBeVisible();
  expect(requests).toBe(1);
});

test('registration fits desktop and mobile in both themes', async ({ page }) => {
  await page.goto('/register');
  for (const theme of ['light','dark']) {
    await page.evaluate(value=>document.documentElement.dataset.theme=value,theme);
    await expect.poll(() => page.locator('.registration-role input:checked + span').evaluate(element => {
      const style = getComputedStyle(element);
      const luminance = color => {
        const [r, g, b] = color.match(/\d+/g).slice(0, 3).map(Number).map(channel => {
          const value = channel / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return r * 0.2126 + g * 0.7152 + b * 0.0722;
      };
      const foreground = luminance(style.color);
      const background = luminance(style.backgroundColor);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    })).toBeGreaterThanOrEqual(4.5);
    for (const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:900});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      for (const name of ['Show password','Show confirm password']) {
        const box=await page.getByRole('button',{name,exact:true}).boundingBox();
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    }
  }
});
